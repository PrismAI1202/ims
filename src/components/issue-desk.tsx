"use client";

import { Explain } from "@/components/info-tip";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FormAction } from "@/lib/action-result";
import type { MrSlipRow, ReturnRow } from "@/server/services/issue-desk";
import { storeByKind, type StoreKind } from "@/lib/stores";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Badge, Mono } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { cn } from "@/components/ui/cn";
import { useSort } from "@/components/use-sort";
import type { SortBy } from "@/lib/sort";
import { slipTurn } from "@/lib/slip-turn";
import { waited } from "@/lib/waited";

// The Issue desk's lists, in the planner's table: MR slips from the shop floor (all stores) and what is still out on issue slips.

const n = (x: number) => (Math.round(x * 1000) / 1000).toLocaleString("en-IN");
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

export const RETURN_REASONS = ["Used more on the line", "Spilled or damaged", "Weighing difference", "Other…"];

/** The store an item is picked from, as a small chip (the store's own short name). */
function StoreChip({ store }: { store: StoreKind }) {
  return <span className="inline-flex h-6 items-center rounded-md border border-line bg-surface-sunken px-2 text-xs font-semibold text-ink-2">{storeByKind(store).label}</span>;
}

const STATUS: Record<MrSlipRow["status"], { label: string; tone: "warn" | "info" | "ok" }> = {
  OPEN: { label: "To issue", tone: "warn" }, PARTIAL: { label: "Partly issued", tone: "info" }, ISSUED: { label: "Issued", tone: "ok" },
};

const time = (iso: string) => new Date(iso).getTime();
// What each column sorts by. Status (the default) keeps slips still to issue first: see slipTurn.
const MR_SORT: SortBy<MrSlipRow> = {
  slip: { of: (r) => r.number, first: "asc" },
  for: { of: (r) => r.job, first: "asc" },
  items: { of: (r) => r.lines.length, first: "desc" },
  raised: { of: (r) => time(r.raisedAt), first: "asc" },
  status: { of: (r) => slipTurn(r) * 1e13 + time(r.startsAt ?? r.raisedAt), first: "asc" },
};
const RETURN_SORT: SortBy<ReturnRow> = {
  slip: { of: (r) => r.slipNumber, first: "asc" },
  item: { of: (r) => r.itemCode, first: "asc" },
  to: { of: (r) => storeByKind(r.store).label, first: "asc" },
  issued: { of: (r) => r.issued, first: "desc" },
  returned: { of: (r) => r.returned, first: "desc" },
  out: { of: (r) => r.out, first: "desc" },
};

export function MrSlipTable({ rows, canIssue }: { rows: MrSlipRow[]; canIssue: boolean }) {
  const router = useRouter();
  const open = (r: MrSlipRow) => router.push(`/issue-desk?slip=${r.id}`, { scroll: false });
  const columns: Column<MrSlipRow>[] = [
    { key: "slip", header: "MR slip", card: "code", cell: (r) => <span className="font-mono font-semibold">{r.number}</span> },
    {
      key: "for", header: "For", card: "title",
      cell: (r) => (
        <span className="flex max-w-72 flex-col py-1.5 whitespace-normal">
          <span className="font-semibold">{r.job ?? "No job planned"}</span>
          <span className="text-xs text-ink-3">{r.machine ? `Machine ${r.machine}` : "Shop floor"}{r.slips.length > 0 ? ` · ${r.slips.join(", ")}` : ""}</span>
        </span>
      ),
    },
    {
      key: "items", header: "Items", card: "meta",
      cell: (r) => (
        <span className="flex max-w-80 flex-col gap-0.5 py-1.5">
          <span className="truncate" title={r.lines.map((l) => `${l.code} ${n(l.qty)} ${l.uom}`).join(", ")}>
            {r.lines.length} item{r.lines.length === 1 ? "" : "s"}: {r.lines.slice(0, 2).map((l) => l.code).join(", ")}{r.lines.length > 2 ? ` +${r.lines.length - 2}` : ""}
          </span>
          {r.lines.filter((l) => l.short > 0).map((l) => (
            <span key={l.code} className="whitespace-normal text-xs font-semibold text-danger-ink">{l.code}: needs {n(l.qty - l.issued)} {l.uom}, {l.have > 0 ? `only ${n(l.have)} in store` : "none in store"}</span>
          ))}
          <span className="flex gap-1">{[...new Set(r.lines.map((l) => l.store))].map((st) => <StoreChip key={st} store={st} />)}</span>
        </span>
      ),
    },
    {
      key: "raised", header: "Raised", card: "meta",
      cell: (r) => <span className={cn(r.late && r.status !== "ISSUED" && "font-semibold text-danger-ink")}>{r.status === "ISSUED" ? hhmm(r.raisedAt) : `${waited(r.waitedMin)} ago`}</span>,
    },
    { key: "status", header: "Status", card: "badge", cell: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
    {
      key: "act", header: "", align: "right",
      cell: (r) => {
        if (r.status === "ISSUED" || !canIssue) return <span className="text-sm text-ink-3">View</span>;
        if (r.supply === "none") return <span className="text-sm font-semibold text-danger-ink">Waiting for stock</span>;
        return <span className={cn(r.status === "PARTIAL" ? btnSecondaryCls : btnCls, "min-h-9! px-3! text-[13px]")}>{r.status === "PARTIAL" ? "Issue the rest" : "Approve & issue"}</span>;
      },
    },
  ];
  const t = useSort(rows, columns, MR_SORT, "status");
  return (
    <>
    {t.picker}
    <DataTable rows={t.sorted} rowId={(r) => r.id} columns={t.columns} sort={t.sort} caption="MR slips" onOpen={open}
      labels={{ selected: (k) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id) => `Select ${id}` }}
      empty={<p className="p-6 text-center text-sm text-ink-3">No MR slips waiting. New ones from the shop floor show here.</p>} />
    </>
  );
}

export function ReturnsTable({ rows, canTake }: { rows: ReturnRow[]; canTake: boolean }) {
  const router = useRouter();
  const columns: Column<ReturnRow>[] = [
    { key: "slip", header: "Issue slip", card: "code", cell: (r) => <span className="flex flex-col py-1.5"><span className="font-mono font-semibold">{r.slipNumber}</span><span className="text-xs text-ink-3">{r.requestNumber}{r.machine ? ` · ${r.machine}` : ""}</span></span> },
    { key: "item", header: "Item", card: "title", cell: (r) => <span className="flex flex-col"><span className="font-semibold">{r.itemCode}</span><span className="text-xs text-ink-3"><Mono>{r.lotNumber}</Mono>{r.bags.length > 0 && <> · bag {r.bags.join(", ")}</>}</span></span> },
    { key: "to", header: "Return to", card: "meta", cell: (r) => <span className="inline-flex items-center gap-1.5"><StoreChip store={r.store} />{r.from && <span className="text-xs text-ink-3">{r.from}</span>}</span> },
    { key: "issued", header: "Issued", align: "right", card: "meta", cell: (r) => <><span className="text-ink-3 md:hidden">Issued </span>{n(r.issued)} {r.uom}<span className="block text-xs text-ink-3">{day(r.issuedAt)}</span></> },
    { key: "returned", header: "Returned", align: "right", card: "meta", cell: (r) => <><span className="text-ink-3 md:hidden">Returned </span>{n(r.returned)}</> },
    { key: "out", header: "To return", align: "right", card: "badge", cell: (r) => <b className="font-mono">{n(r.out)} {r.uom}</b> },
    { key: "act", header: "", align: "right", cell: () => (canTake ? <span className={cn(btnCls, "min-h-9! px-3! text-[13px]")}>Check &amp; put away</span> : null) },
  ];
  const t = useSort(rows, columns, RETURN_SORT, "slip");
  return (
    <>
    {t.picker}
    <DataTable rows={t.sorted} rowId={(r) => r.key} columns={t.columns} sort={t.sort} caption="Returns to check" onOpen={canTake ? (r) => router.push(`/issue-desk?tab=returns&ret=${encodeURIComponent(r.key)}`, { scroll: false }) : undefined}
      labels={{ selected: (k) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id) => `Select ${id}` }}
      empty={<p className="p-6 text-center text-sm text-ink-3">Nothing to take back. Anything given beyond what a job needs shows here until it is returned.</p>} />
    </>
  );
}

/** Weighing back what is left of an issue slip into a bin of the store it came from. */
export function ReturnForm({ row, action }: { row: ReturnRow; action: FormAction }) {
  const [qty, setQty] = useState(String(n(row.out)).replace(/,/g, ""));
  const [reason, setReason] = useState("");
  const diff = Number(qty) - row.out;
  const off = qty !== "" && Math.abs(diff) > 1e-9;
  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="lot" value={row.lotNumber} />
      <input type="hidden" name="slip" value={row.slipNumber} />
      <dl className="grid grid-cols-3 gap-3 rounded-xl border border-line bg-surface p-3 text-sm">
        <div><dt className="text-xs text-ink-3">Issued <Explain word="Issued" /></dt><dd className="font-mono">{n(row.issued)} {row.uom}</dd></div>
        <div><dt className="text-xs text-ink-3">Returned so far <Explain word="Returned so far" /></dt><dd className="font-mono">{n(row.returned)} {row.uom}</dd></div>
        <div><dt className="text-xs text-ink-3">To return <Explain word="To return" /></dt><dd className="font-mono font-semibold">{n(row.out)} {row.uom}</dd></div>
      </dl>
      {row.bags.length > 0 && <p className="text-sm">Went out as bag <Mono>{row.bags.join(", ")}</Mono> on {row.slipNumber}. Check the tag on what comes back.</p>}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-[13px] font-semibold">Weighed / counted ({row.uom})
          <input name="qty" type="number" min="0.001" max={row.left} step="any" required value={qty} onChange={(e) => setQty(e.target.value)} className={`${inputCls} font-mono`} />
        </label>
        <label className="text-[13px] font-semibold">Put away in
          <select name="bin" required defaultValue={row.bins[0]?.code} className={inputCls}>
            {row.bins.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
          </select>
        </label>
      </div>
      {off && (
        <div className="space-y-2 rounded-[10px] bg-warn-bg px-3 py-2 text-warn-ink">
          <p className="text-[13px] font-semibold">{diff < 0 ? `${n(-diff)} ${row.uom} less than expected. The rest stays open on the slip.` : `${n(diff)} ${row.uom} more than expected.`}</p>
          <label className="block text-[13px] font-semibold">Reason
            <select name="reason" required value={reason} onChange={(e) => setReason(e.target.value)} className={`${inputCls} bg-surface font-normal`}>
              <option value="" disabled>Pick one</option>
              {RETURN_REASONS.map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
          {reason === "Other…" && <label className="block text-[13px] font-semibold">Say why<input name="reasonNote" required minLength={3} maxLength={200} className={`${inputCls} bg-surface font-normal`} /></label>}
        </div>
      )}
      {row.bins.length === 0 && <p className="text-sm text-danger-ink">The {storeByKind(row.store).name} has no storage bin. Add one on the Stores bin map first.</p>}
      <div className="flex justify-end"><button className={btnCls} disabled={row.bins.length === 0}>Put away</button></div>
    </Form>
  );
}

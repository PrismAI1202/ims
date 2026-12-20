"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FormAction } from "@/lib/action-result";
import type { MrSlipRow, ReturnRow } from "@/server/services/issue-desk";
import { storeByKind, type StoreKind } from "@/lib/stores";
import { btnCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Badge, Mono } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { LinesEditor, useLines, type LineOption } from "@/components/order-lines";
import { cn } from "@/components/ui/cn";
import { useSort } from "@/components/use-sort";
import type { SortBy } from "@/lib/sort";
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
  OPEN: { label: "To issue", tone: "warn" }, PARTIAL: { label: "Part issued", tone: "info" }, ISSUED: { label: "Issued", tone: "ok" },
};

const time = (iso: string) => new Date(iso).getTime();
// What each column sorts by. Status (the default) keeps slips still to issue first, oldest first, and issued ones after them.
const MR_SORT: SortBy<MrSlipRow> = {
  slip: { of: (r) => r.number, first: "asc" },
  for: { of: (r) => r.job, first: "asc" },
  items: { of: (r) => r.lines.length, first: "desc" },
  stores: { of: (r) => [...new Set(r.lines.map((l) => storeByKind(l.store).label))].join(", "), first: "asc" },
  raised: { of: (r) => time(r.raisedAt), first: "asc" },
  status: { of: (r) => (r.status === "ISSUED" ? 1e13 : 0) + time(r.raisedAt), first: "asc" },
};
const RETURN_SORT: SortBy<ReturnRow> = {
  slip: { of: (r) => r.slipNumber, first: "asc" },
  item: { of: (r) => r.itemCode, first: "asc" },
  to: { of: (r) => storeByKind(r.store).label, first: "asc" },
  issued: { of: (r) => r.issued, first: "desc" },
  used: { of: (r) => r.issued - r.out, first: "desc" },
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
        <span className="flex flex-col py-1.5">
          <span className="font-semibold">{r.job ?? "No job planned"}</span>
          <span className="text-xs text-ink-3">{r.machine ? `Machine ${r.machine}` : "Shop floor"}{r.slips.length > 0 ? ` · ${r.slips.join(", ")}` : ""}</span>
        </span>
      ),
    },
    {
      key: "items", header: "Items", card: "meta",
      cell: (r) => (
        <span className="block max-w-72 truncate" title={r.lines.map((l) => `${l.code} ${n(l.qty)} ${l.uom}`).join(", ")}>
          {r.lines.length} · {r.lines.slice(0, 2).map((l) => l.code).join(", ")}{r.lines.length > 2 ? ` +${r.lines.length - 2}` : ""}
        </span>
      ),
    },
    { key: "stores", header: "From stores", card: "meta", cell: (r) => <span className="inline-flex gap-1">{[...new Set(r.lines.map((l) => l.store))].map((s) => <StoreChip key={s} store={s} />)}</span> },
    {
      key: "raised", header: "Raised", card: "meta",
      cell: (r) => <span className={cn(r.late && r.status !== "ISSUED" && "font-semibold text-danger-ink")}>{hhmm(r.raisedAt)}{r.status !== "ISSUED" ? ` · ${waited(r.waitedMin)} ago` : ""}</span>,
    },
    { key: "status", header: "Status", card: "badge", cell: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
    {
      key: "act", header: "", align: "right",
      cell: (r) => (r.status !== "ISSUED" && canIssue ? <span className={cn(btnCls, "min-h-9! px-3! text-[13px]")}>Approve &amp; issue</span> : <span className="text-sm text-ink-3">View</span>),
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
    { key: "item", header: "Item", card: "title", cell: (r) => <span className="flex flex-col"><span className="font-semibold">{r.itemCode}</span><span className="text-xs text-ink-3"><Mono>{r.lotNumber}</Mono></span></span> },
    { key: "to", header: "Return to", card: "meta", cell: (r) => <span className="inline-flex items-center gap-1.5"><StoreChip store={r.store} />{r.from && <span className="text-xs text-ink-3">{r.from}</span>}</span> },
    { key: "issued", header: "Issued", align: "right", card: "meta", cell: (r) => <><span className="text-ink-3 md:hidden">Issued </span>{n(r.issued)} {r.uom}<span className="block text-xs text-ink-3">{day(r.issuedAt)}</span></> },
    { key: "used", header: "Used", align: "right", card: "meta", cell: (r) => <><span className="text-ink-3 md:hidden">Used </span>{n(r.issued - r.out)}</> },
    { key: "out", header: "To return", align: "right", card: "badge", cell: (r) => <b className="font-mono">{n(r.out)} {r.uom}</b> },
    { key: "act", header: "", align: "right", cell: () => (canTake ? <span className={cn(btnCls, "min-h-9! px-3! text-[13px]")}>Check &amp; put away</span> : null) },
  ];
  const t = useSort(rows, columns, RETURN_SORT, "slip");
  return (
    <>
    {t.picker}
    <DataTable rows={t.sorted} rowId={(r) => r.key} columns={t.columns} sort={t.sort} caption="Returns to check" onOpen={canTake ? (r) => router.push(`/issue-desk?tab=returns&ret=${encodeURIComponent(r.key)}`, { scroll: false }) : undefined}
      labels={{ selected: (k) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id) => `Select ${id}` }}
      empty={<p className="p-6 text-center text-sm text-ink-3">Nothing is out on an issue slip. Opened sacks and unused parts show here until they come back.</p>} />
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
        <div><dt className="text-xs text-ink-3">Issued</dt><dd className="font-mono">{n(row.issued)} {row.uom}</dd></div>
        <div><dt className="text-xs text-ink-3">Used</dt><dd className="font-mono">{n(row.issued - row.out)} {row.uom}</dd></div>
        <div><dt className="text-xs text-ink-3">Expected back</dt><dd className="font-mono font-semibold">{n(row.out)} {row.uom}</dd></div>
      </dl>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-[13px] font-semibold">Weighed / counted ({row.uom})
          <input name="qty" type="number" min="0.001" max={row.out} step="any" required value={qty} onChange={(e) => setQty(e.target.value)} className={`${inputCls} font-mono`} />
        </label>
        <label className="text-[13px] font-semibold">Put away in
          <select name="bin" required defaultValue={row.bins[0]?.code} className={inputCls}>
            {row.bins.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
          </select>
        </label>
      </div>
      {off && (
        <div className="space-y-2 rounded-[10px] bg-warn-bg px-3 py-2 text-warn-ink">
          <p className="text-[13px] font-semibold">{diff < 0 ? `${n(-diff)} ${row.uom} less than expected` : `${n(diff)} ${row.uom} more than expected`}. The rest stays open on the slip.</p>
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

/** Production's MR slip: a machine and any number of items. */
export function RaiseRequestForm({ action, items, machines }: { action: FormAction; items: (LineOption & { store: StoreKind })[]; machines: { id: string; code: string }[] }) {
  const lines = useLines();
  const store = new Map(items.map((i) => [i.id, i.store]));
  return (
    <Form action={action} className="space-y-4">
      <label className="block text-[13px] font-semibold">Machine
        <select name="machineId" defaultValue="" className={inputCls}>
          <option value="">Not for one machine</option>
          {machines.map((m) => <option key={m.id} value={m.id}>{m.code}</option>)}
        </select>
      </label>
      <LinesEditor lines={lines} options={items} mode="dispatch" itemLabel="Item" note={(o) => `From the ${storeByKind(store.get(o.id) ?? "RM").name}`} />
      <div className="flex justify-end"><button className={btnCls}>Send MR slip</button></div>
    </Form>
  );
}

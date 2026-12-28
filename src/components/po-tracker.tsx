"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Play } from "lucide-react";
import type { PartRow, PoSummary, WeekCell } from "@/server/services/po-tracker";
import type { PoState } from "@/lib/po-progress";
import type { SortBy } from "@/lib/sort";
import { CustomerPoAmendments } from "@/components/customer-po-amendments";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { DataTable, type Column } from "@/components/ui/data-table";
import { btnSecondaryCls } from "@/components/flash";
import { useSort } from "@/components/use-sort";

// Customer POs as a table: what is still to deliver, what is ready for it, and how late it is. A row opens to the PO's parts, which are
// fetched then, so a list of hundreds of POs stays light. Used on Customer demand, Orders and a customer's page.

const STATUS: Record<PoState, { label: string; tone: "danger" | "warn" | "ok" | "info" | "neutral" }> = {
  overdue: { label: "Overdue", tone: "danger" }, "at-risk": { label: "At risk", tone: "warn" }, "on-track": { label: "On track", tone: "info" },
  "not-started": { label: "Not started", tone: "neutral" }, delivered: { label: "Waiting for POD", tone: "warn" }, closed: { label: "Closed", tone: "ok" },
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
const n = (x: number) => x.toLocaleString("en-IN");
const daysLate = (due: string, today: string) => Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
const PAGE = 25;
const LABELS = { selected: (k: number) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
/** Shown only on a phone card, where there is no column title to say what the figure is. */
const On = ({ children }: { children: React.ReactNode }) => <span className="text-ink-3 md:hidden">{children} </span>;
const Qty = ({ v, label, tone }: { v: number; label: string; tone?: string }) => <><On>{label}</On>{v ? <span className={tone}>{n(v)}</span> : <span className="text-ink-3">—</span>}</>;

function Due({ date, today, label = "Due" }: { date: string | null; today: string; label?: string }) {
  if (!date) return <><On>{label}</On><span className="text-ink-3">—</span></>;
  const late = daysLate(date, today);
  return <span className="inline-block leading-tight"><On>{label}</On>{day(date)}{late > 0 && <span className="ml-1 text-xs font-semibold text-danger-ink md:ml-0 md:block">{n(late)} day{late === 1 ? "" : "s"} overdue</span>}</span>;
}

const poColumns = (today: string, openKey: string | null): Column<PoSummary>[] => [
  {
    key: "po", header: "Customer PO", card: "code",
    cell: (r) => (
      <span className="flex items-center gap-2 py-1.5">
        <ChevronRight size={16} aria-hidden className={cn("hidden flex-none text-ink-3 transition-transform md:block", openKey === r.key && "rotate-90")} />
        <span className="min-w-0"><span className="block font-mono font-semibold">{r.poNumber ?? "No PO number"}</span>
          {r.machines.length > 0 && <span title={r.machines.join(", ")} className="flex items-center gap-1 font-sans text-xs font-semibold text-ok-ink"><Play size={10} aria-hidden /> Moulding now</span>}</span>
      </span>
    ),
  },
  { key: "customer", header: "Customer", card: "title", cell: (r) => r.customer },
  { key: "status", header: "Status", card: "badge", cell: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge> },
  { key: "due", header: "Next due", card: "meta", cell: (r) => <Due date={r.nextDue} today={today} /> },
  { key: "left", header: "Left to send", card: "meta", align: "right", cell: (r) => <><On>Left</On><b>{r.left ? n(r.left) : "—"}</b></> },
  { key: "partsLeft", header: "Parts left", card: "meta", align: "right", cell: (r) => <><On>Parts left</On>{r.partsLeft} <span className="text-xs text-ink-3">of {r.parts}</span></> },
  { key: "ready", header: "Ready to send", card: "meta", align: "right", cell: (r) => <Qty v={r.ready} label="Ready" tone="font-semibold text-ok-ink" /> },
  { key: "qc", header: "Waiting QC", card: "meta", align: "right", cell: (r) => <Qty v={r.waitingQc} label="Waiting QC" tone="text-warn-ink" /> },
  { key: "wip", header: "In WIP", card: "meta", align: "right", cell: (r) => <><Qty v={r.wip + r.assembly} label="In WIP" />{r.assembly > 0 && <span className="text-xs text-ink-3 md:block"> {n(r.assembly)} at assembly</span>}</> },
  { key: "planned", header: "On the plan", card: "meta", align: "right", cell: (r) => <Qty v={r.planned} label="On the plan" /> },
  { key: "notPlanned", header: "Not planned", card: "meta", align: "right", cell: (r) => <Qty v={r.notPlanned} label="Not planned" tone="font-semibold text-danger-ink" /> },
  { key: "ordered", header: "Ordered", card: "meta", align: "right", cell: (r) => <Qty v={r.qty} label="Ordered" /> },
];
const RANK: PoState[] = ["overdue", "at-risk", "on-track", "not-started", "delivered", "closed"];
const poSort: SortBy<PoSummary> = {
  po: { of: (r) => r.poNumber, first: "asc" }, customer: { of: (r) => r.customer, first: "asc" }, due: { of: (r) => r.nextDue, first: "asc" }, left: { of: (r) => r.left, first: "desc" },
  partsLeft: { of: (r) => r.partsLeft, first: "desc" }, ready: { of: (r) => r.ready, first: "desc" }, qc: { of: (r) => r.waitingQc, first: "desc" }, wip: { of: (r) => r.wip + r.assembly, first: "desc" }, planned: { of: (r) => r.planned, first: "desc" },
  notPlanned: { of: (r) => r.notPlanned, first: "desc" }, ordered: { of: (r) => r.qty, first: "desc" }, status: { of: (r) => RANK.indexOf(r.status), first: "asc" },
};

type Loaded = { parts?: PartRow[]; error?: string };

export function PoTrackerList({ rows, today }: { rows: PoSummary[]; today: string }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const { sorted, columns, picker, sort } = useSort(rows, poColumns(today, openKey), poSort);

  const load = async (key: string) => {
    setLoaded((s) => ({ ...s, [key]: s[key]?.parts ? s[key] : {} })); // what was there stays up while it is fetched again
    let got: Loaded;
    try {
      const res = await fetch(`/api/v1/customer-po?po=${encodeURIComponent(key)}`);
      const body = await res.json();
      got = res.ok ? { parts: body } : { error: body.error };
    } catch { got = { error: "Couldn't load the parts. Check your connection." }; }
    setLoaded((s) => ({ ...s, [key]: got }));
  };
  const toggle = (r: PoSummary) => {
    if (openKey === r.key) return setOpenKey(null);
    setOpenKey(r.key);
    void load(r.key);
  };

  if (rows.length === 0) return <p className="rounded-[10px] border border-line bg-surface p-6 text-center text-sm text-ink-3">No POs match. Try another filter, or log one with New Customer PO.</p>;
  return (
    <div>
      {picker}
      <DataTable rows={sorted.slice(0, limit)} rowId={(r) => r.key} columns={columns} sort={sort} caption="Customer POs" labels={LABELS} onOpen={toggle}
        detail={(r) => (openKey === r.key ? <PoDetail po={r} got={loaded[r.key] ?? {}} today={today} onRetry={() => void load(r.key)} /> : null)}
        footer={rows.length > limit && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-sm text-ink-3">
            <span>Showing {limit} of {n(rows.length)} POs</span><button type="button" onClick={() => setLimit(limit + PAGE)} className={btnSecondaryCls}>Show more</button>
          </div>
        )} />
    </div>
  );
}

const leftOf = (p: PartRow) => p.qty - p.delivered;
const nextOf = (p: PartRow) => p.weeks.find((w) => w.delivered < w.qty)?.dueDate ?? null;
const total = (p: PartRow, k: "packed" | "qcPassed" | "waitingQc" | "assembly" | "wip" | "planned" | "notPlanned") => p.weeks.reduce((a, w) => a + w[k], 0);

/** Where the rest of a part is, in words. */
function Stands({ p }: { p: PartRow }) {
  if (leftOf(p) === 0) return <span className="font-semibold text-ok-ink">✓ All delivered</span>;
  const planned = total(p, "planned"), by = p.weeks.map((w) => w.readyBy).filter((x): x is string => !!x).sort().at(-1), tooLate = p.weeks.some((w) => w.readyBy && w.readyBy > w.dueDate);
  const machines = [...new Set(p.weeks.flatMap((w) => w.mouldingNow))];
  const bits: [string, string][] = ([
    ["text-ok-ink", total(p, "packed"), "packed"], ["text-ok-ink", total(p, "qcPassed"), "passed QC"], ["text-warn-ink", total(p, "waitingQc"), "waiting QC"],
    ["text-ink-2", total(p, "assembly"), "at assembly"], ["text-ink-2", total(p, "wip"), "in WIP"],
    [tooLate ? "text-danger-ink" : "text-ink-2", planned, `on the plan${by ? `, ready ${day(by)}` : ""}`], ["font-semibold text-danger-ink", total(p, "notPlanned"), "not planned"],
  ] as [string, number, string][]).filter(([, q]) => q > 0).map(([cls, q, what]) => [cls, `${n(q)} ${what}`]);
  return (
    <span className="flex flex-col py-1.5 text-[13px] leading-snug">
      {bits.map(([cls, t]) => <span key={t} className={cls}>{t}</span>)}
      {machines.length > 0 && <span className="flex items-center gap-1 font-semibold text-ok-ink"><Play size={10} aria-hidden /> Moulding now on {machines.join(", ")}</span>}
    </span>
  );
}

/** One delivery date of a part: done, or how much of it is left. */
function Delivery({ w, today }: { w: WeekCell; today: string }) {
  const left = w.qty - w.delivered, late = left > 0 && w.dueDate < today;
  return (
    <span className={cn("inline-flex items-baseline gap-1.5 rounded-md border px-1.5 py-0.5 text-xs", late ? "border-danger-ink/40 bg-danger-bg text-danger-ink" : left ? "border-line bg-surface text-ink-2" : "border-line bg-ok-bg text-ok-ink")}>
      <span className="font-semibold">{day(w.dueDate)}{w.type === "SPOT" && " (spot)"}</span><span className="tabular-nums">{left ? (w.delivered ? `${n(left)} left of ${n(w.qty)}` : n(w.qty)) : `✓ ${n(w.qty)}`}</span>
    </span>
  );
}

const partSort: SortBy<PartRow> = {
  part: { of: (p) => p.code, first: "asc" }, next: { of: nextOf, first: "asc" }, left: { of: leftOf, first: "desc" }, sent: { of: (p) => p.delivered, first: "desc" }, ordered: { of: (p) => p.qty, first: "desc" },
  stands: { of: (p) => total(p, "notPlanned"), first: "desc" },
};

function PoDetail({ po, got, today, onRetry }: { po: PoSummary; got: Loaded; today: string; onRetry: () => void }) {
  const [all, setAll] = useState(false);
  const parts = got.parts ?? [], unfinished = parts.filter((p) => leftOf(p) > 0);
  const some = !all && unfinished.length > 0 && unfinished.length < parts.length;
  const columns: Column<PartRow>[] = [
    { key: "part", header: "Part", card: "title", cell: (p) => <span className="block py-1.5"><span className="block font-mono text-[13px] font-semibold">{p.code}</span><span className="block max-w-64 truncate text-xs font-normal text-ink-3" title={p.name}>{p.name}</span></span> },
    { key: "next", header: "Next due", card: "meta", cell: (p) => <Due date={nextOf(p)} today={today} /> },
    { key: "left", header: "Left to send", card: "meta", align: "right", cell: (p) => <><On>Left</On><b>{leftOf(p) ? n(leftOf(p)) : "—"}</b></> },
    { key: "stands", header: "Where the rest is", card: "meta", cell: (p) => <Stands p={p} /> },
    { key: "sent", header: "Delivered", card: "meta", align: "right", cell: (p) => <Qty v={p.delivered} label="Delivered" /> },
    { key: "ordered", header: "Ordered", card: "meta", align: "right", cell: (p) => <Qty v={p.qty} label="Ordered" /> },
    { key: "dates", header: "Delivery dates", card: "meta", cell: (p) => <span className="flex flex-wrap gap-1 whitespace-nowrap py-1.5 md:min-w-72">{p.weeks.map((w) => <Delivery key={w.id} w={w} today={today} />)}</span> },
  ];
  const table = useSort(some ? unfinished : parts, columns, partSort);
  if (got.error) return <p role="alert" className="flex flex-wrap items-center gap-3 p-2 text-sm text-danger-ink">{got.error}<button type="button" onClick={onRetry} className={btnSecondaryCls}>Try again</button></p>;
  if (!got.parts) return <p role="status" className="p-2 text-sm text-ink-3">Loading the parts…</p>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-ink-2">
        <span>
          {n(po.delivered)} of {n(po.qty)} delivered{po.poDate && `. PO date ${day(po.poDate)}`}{po.closeDate && `, closes by ${day(po.closeDate)}`}{po.forecast > 0 && `. Next month, not firm yet: ${n(po.forecast)}`}
          {po.notes && <span className="block max-w-[100ch] text-xs text-ink-3">{po.notes}</span>}
        </span>
        {po.amendments > 0 && <CustomerPoAmendments poKey={po.key} poNumber={po.poNumber} count={po.amendments} />}
        {po.delivered > 0 && <Link href={`/orders/close?po=${encodeURIComponent(po.key)}`} className={cn(btnSecondaryCls, "inline-flex items-center")}>{po.status === "closed" ? "See proof of delivery" : "Upload proof of delivery"}</Link>}
        {unfinished.length > 0 && unfinished.length < parts.length && (
          <button type="button" aria-pressed={all} onClick={() => setAll(!all)} className="min-h-10 cursor-pointer font-semibold text-accent">{all ? `Show only the ${unfinished.length} not finished` : `Show all ${parts.length} parts`}</button>
        )}
      </div>
      {table.sorted.length > 1 && table.picker}
      <DataTable rows={table.sorted} rowId={(p) => p.fgItemId} columns={table.columns} sort={table.sort} caption={`Parts on ${po.poNumber ?? "this PO"}`} labels={LABELS} />
    </div>
  );
}

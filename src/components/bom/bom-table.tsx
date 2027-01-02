"use client";
import { ratesText } from "@/lib/run-time";

import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useSort } from "@/components/use-sort";
import { fmtDay, fmtTime } from "@/lib/plant-time";
import type { SortBy } from "@/lib/sort";
import type { BomRow, BomRun } from "@/server/services/bom-view";
import { num, plural } from "@/components/partners/format";
import { Blend } from "./recipe";
import { QcCell, qcMissing, type ItemQc } from "./qc-strip";

// The list on BOMs: a table on a laptop, cards on a phone. A row opens the part's BOM.

const LABELS = { selected: (n: number) => `${n} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const machines = (runs: BomRun[]) => [...new Set(runs.map((r) => r.machine))].join(", ");
const when = (runs: BomRun[]) => (runs.some((r) => r.running) ? "Running now" : `${fmtDay(runs[0].start)}, ${fmtTime(runs[0].start)}`);

const part: Column<BomRow> = {
  key: "part", header: "Part", card: "title",
  cell: (r) => (
    <span className="flex min-w-0 flex-col py-2">
      <span className="font-semibold md:max-w-72 md:truncate" title={r.title}>{r.title}</span>
      <span className="text-[13px] font-normal text-ink-2 md:max-w-72 md:truncate" title={r.model ? r.name : undefined}>{r.model ? r.name : r.code}</span>
      <span className="text-[13px] font-normal text-ink-3">{r.cavities} cav · {num(r.partWeightG)} g · {r.rates.length ? ratesText(r.rates) : <span className="text-warn-ink">no run time</span>}</span>
      <span className="text-[13px] font-normal text-ink-3 md:max-w-72 md:truncate">Mould {r.mouldName && r.mouldName !== r.name ? r.mouldName : r.mould}</span>
      {r.customers.length > 0 && <span className="text-[13px] font-normal text-ink-3 md:max-w-72 md:truncate">{r.customers.map((c) => c.name).join(", ")}</span>}
    </span>
  ),
};
const blend: Column<BomRow> = { key: "blend", header: "Blend", card: "meta", cell: (r) => <span className="block py-2"><Blend lines={r.lines} regrind={r.regrindPct} /></span> };
const extras: Column<BomRow> = {
  key: "extras", header: "Inserts and packing", card: "meta",
  cell: (r) => {
    const of = (kind: string) => r.lines.filter((l) => l.kind === kind);
    const inserts = of("BOP"), packing = of("PACKAGING");
    if (!inserts.length && !packing.length) return <span className="text-ink-3">None</span>;
    return <span title={[...inserts, ...packing].map((l) => l.name).join(", ")}>{[inserts.length && plural(inserts.length, "insert"), packing.length && `${packing.length} packing`].filter(Boolean).join(", ")}</span>;
  },
};

/** What the BOM allows in place of its materials: the approved grades of each, and regrind, with the most they may replace. */
const standIns: Column<BomRow> = {
  key: "alts", header: "Stand-ins", card: "meta",
  cell: (r) => {
    const fors = [...new Set(r.alternates.filter((a) => a.kind === "GRADE").map((a) => a.forItemId))];
    if (!fors.length && !r.regrindPct) return <span className="text-ink-3"><span className="md:hidden">No stand-ins</span><span className="max-md:hidden">None</span></span>;
    return (
      <span className="flex max-w-56 flex-wrap gap-1.5 py-2">
        {fors.map((id) => {
          const g = r.alternates.filter((a) => a.kind === "GRADE" && a.forItemId === id), limit = g.reduce<number | null>((m, a) => (a.maxPct === null ? m : Math.min(m ?? 100, a.maxPct)), null);
          return <span key={id} title={`For ${g[0].forCode}: ${g.map((a) => `${a.label}, ${a.detail}`).join("; ")}`} className={`${chip} bg-primary-soft text-primary-ink`}><span className="min-w-0 truncate">{g.length === 1 ? g[0].label : `${g.length} for ${g[0].forCode}`}</span>{limit !== null && limit < 100 && <span className="flex-none">≤ {num(limit)}%</span>}</span>;
        })}
        {r.regrindPct > 0 && <span className={`${chip} bg-warn-bg text-warn-ink`}>Regrind ≤ {num(r.regrindPct)}%</span>}
      </span>
    );
  },
};
const chip = "inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-[13px] font-semibold";

export function BomTable({ rows, plan, qc, footer, empty }: { rows: BomRow[]; plan: boolean; /** The checks of each part with their presets. */ qc: Record<string, ItemQc>; footer?: React.ReactNode; empty: React.ReactNode }) {
  const router = useRouter();
  const quality: Column<BomRow> = { key: "qc", header: "QC presets", card: "meta", cell: (r) => <span className="block py-2"><QcCell qc={qc[r.fgItemId]} /></span> };
  const columns: Column<BomRow>[] = plan ? [
    { key: "machine", header: "Machine", card: "code", cell: (r) => <span className="flex flex-col py-2"><span className="font-semibold">{machines(r.plan!.runs)}</span><span className={`font-sans text-xs ${r.plan!.runs.some((x) => x.running) ? "font-semibold text-primary-ink" : "font-normal text-ink-3"}`}>{when(r.plan!.runs)}</span></span> },
    part,
    { key: "qty", header: "To make", card: "meta", align: "right", cell: (r) => <span className="font-semibold">{num(r.plan!.qty)}<span className="font-normal text-ink-3 md:hidden"> to make</span></span> },
    { ...blend, cell: (r) => <span className="block space-y-1 py-2"><Blend lines={r.lines} regrind={r.regrindPct} /><span className="block text-[13px] font-normal text-ink-2">{extras.cell(r)}</span></span> }, standIns, quality,
    { key: "stores", header: "Stores", card: "badge", cell: ({ plan: p }) => p!.short.length === 0 ? <Badge tone="ok">Enough</Badge> : (
      <span className="flex flex-col items-start gap-0.5" title={p!.short.map((s) => `${s.name}: short by ${num(s.qty)} ${s.uom}`).join("\n")}>
        <Badge tone="danger">Short of {p!.short.length === 1 ? p!.short[0].code : `${p!.short.length} items`}</Badge>
      </span>
    ) },
  ] : [
    part,
    blend, extras, standIns, quality,
    { key: "plan", header: "Machine", card: "meta", cell: (r) => r.plan ? <span><b className="font-semibold">{machines(r.plan.runs)}</b> <span className="text-ink-3">{when(r.plan.runs)}</span></span> : <span className="text-ink-3">Not this week</span> },
  ];
  const sortBy: SortBy<BomRow> = plan ? {
    machine: { of: (r) => r.plan!.runs[0].machine, first: "asc" }, part: { of: (r) => r.code, first: "asc" }, qty: { of: (r) => r.plan!.qty, first: "desc" }, stores: { of: (r) => r.plan!.short.length, first: "desc" }, qc: { of: (r) => (qcMissing(qc[r.fgItemId]) ? 1 : 0), first: "desc" },
  } : {}; // all parts are paged by the server
  const { sorted, columns: cols, sort } = useSort(rows, columns, sortBy);
  return (
    <DataTable rows={sorted} rowId={(r) => r.id} columns={cols} sort={plan ? sort : undefined} caption={plan ? "Parts on the machines" : "All parts"} labels={LABELS} footer={footer}
      onOpen={(r) => router.push(`/bom/${r.id}`)} empty={<div className="p-4 text-sm text-ink-3">{empty}</div>} />
  );
}

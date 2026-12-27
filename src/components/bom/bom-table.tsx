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

// The list on BOMs: a table on a laptop, cards on a phone. A row opens the part's BOM.

const LABELS = { selected: (n: number) => `${n} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const machines = (runs: BomRun[]) => [...new Set(runs.map((r) => r.machine))].join(", ");
const when = (runs: BomRun[]) => (runs.some((r) => r.running) ? "Running now" : `${fmtDay(runs[0].start)}, ${fmtTime(runs[0].start)}`);

const part: Column<BomRow> = {
  key: "part", header: "Part", card: "title",
  cell: (r) => (
    <span className="flex min-w-0 flex-col py-2">
      <span className="font-semibold md:max-w-72 md:truncate" title={r.title}>{r.title}</span>
      <span className="text-xs font-normal text-ink-3 md:max-w-72 md:truncate" title={r.model ? r.name : undefined}>{r.model ? r.name : r.code}, mould {r.mouldName && r.mouldName !== r.name ? r.mouldName : r.mould}</span>
      {r.customers.length > 0 && <span className="text-xs font-normal text-ink-2">{r.customers.map((c) => c.name).join(", ")}</span>}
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

export function BomTable({ rows, plan, footer, empty }: { rows: BomRow[]; plan: boolean; footer?: React.ReactNode; empty: React.ReactNode }) {
  const router = useRouter();
  const columns: Column<BomRow>[] = plan ? [
    { key: "machine", header: "Machine", card: "code", cell: (r) => <span className="flex flex-col py-2"><span className="font-semibold">{machines(r.plan!.runs)}</span><span className={`font-sans text-xs ${r.plan!.runs.some((x) => x.running) ? "font-semibold text-primary-ink" : "font-normal text-ink-3"}`}>{when(r.plan!.runs)}</span></span> },
    part,
    { key: "qty", header: "To make", card: "meta", align: "right", cell: (r) => <span className="font-semibold">{num(r.plan!.qty)}<span className="font-normal text-ink-3 md:hidden"> to make</span></span> },
    blend, extras,
    { key: "stores", header: "Stores", card: "badge", cell: ({ plan: p }) => p!.short.length === 0 ? <Badge tone="ok">Enough</Badge> : (
      <span className="flex flex-col items-start gap-0.5" title={p!.short.map((s) => `${s.name}: short by ${num(s.qty)} ${s.uom}`).join("\n")}>
        <Badge tone="danger">Short of {p!.short.length === 1 ? p!.short[0].code : `${p!.short.length} items`}</Badge>
      </span>
    ) },
  ] : [
    part,
    { key: "shot", header: "Shot", card: "meta", cell: (r) => <span className="text-ink-2">{plural(r.cavities, "cavity", "cavities")}, {num(r.partWeightG)} g a part<span className="block">{r.rates.length ? ratesText(r.rates) : "No run time"}</span></span> },
    blend, extras,
    { key: "plan", header: "On the machines", card: "meta", cell: (r) => r.plan ? <span><b className="font-semibold">{machines(r.plan.runs)}</b> <span className="text-ink-3">{when(r.plan.runs)}</span></span> : <span className="text-ink-3">Not this week</span> },
  ];
  const sortBy: SortBy<BomRow> = plan ? {
    machine: { of: (r) => r.plan!.runs[0].machine, first: "asc" }, part: { of: (r) => r.code, first: "asc" }, qty: { of: (r) => r.plan!.qty, first: "desc" }, stores: { of: (r) => r.plan!.short.length, first: "desc" },
  } : {};
  const { sorted, columns: cols, sort } = useSort(rows, columns, sortBy);
  return (
    <DataTable rows={sorted} rowId={(r) => r.id} columns={cols} sort={plan ? sort : undefined} caption={plan ? "Parts on the machines" : "All parts"} labels={LABELS} footer={footer}
      onOpen={(r) => router.push(`/bom/${r.id}`)} empty={<div className="p-4 text-sm text-ink-3">{empty}</div>} />
  );
}

"use client";

import Link from "next/link";
import type { ConsumableRow } from "@/server/services/consumables";
import type { SortBy } from "@/lib/sort";
import { btnSecondaryCls } from "@/components/flash";
import { Badge } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useSort } from "@/components/use-sort";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: x < 10 ? 1 : 0 });
const Fig = ({ label, children }: { label: string; children: React.ReactNode }) => <><span className="text-ink-3 md:hidden">{label} </span>{children}</>;
const LABELS = { selected: (k: number) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const sortBy: SortBy<ConsumableRow> = {
  item: { of: (r) => r.code, first: "asc" }, have: { of: (r) => r.have, first: "desc" }, used: { of: (r) => r.perDay, first: "desc" }, lasts: { of: (r) => r.lasts, first: "asc" },
  coming: { of: (r) => r.coming + r.waiting, first: "desc" }, order: { of: (r) => r.order, first: "desc" },
};

/** Consumables by how long they last. The store incharge orders from here; the planner sees the same list without the button. */
/** `initialSort` marks a column as the starting order (Stores › Restock uses "lasts"); without it rows keep the urgency order below. */
export function ConsumablesTable({ rows, canOrder, initialSort }: { rows: ConsumableRow[]; canOrder: boolean; initialSort?: keyof typeof sortBy }) {
  const columns: Column<ConsumableRow>[] = [
    { key: "item", header: "Item", card: "title", cell: (r) => <span className="flex flex-col py-1.5"><span className="font-semibold">{r.code}</span><span className="text-xs font-normal text-ink-3">{r.name}</span></span> },
    { key: "have", header: "Have", card: "meta", align: "right", cell: (r) => <Fig label="Have">{n(r.have)} <span className="text-xs text-ink-3">{r.uom}</span></Fig> },
    { key: "used", header: "Used a day", card: "meta", align: "right", cell: (r) => <Fig label="Used a day">{r.perDay ? n(r.perDay) : "—"}</Fig> },
    { key: "lasts", header: "Lasts", card: "meta", align: "right", cell: (r) => <Fig label="Lasts">{r.lasts === null ? "—" : `${r.lasts} day${r.lasts === 1 ? "" : "s"}`}</Fig> },
    { key: "coming", header: "On order", card: "meta", align: "right", cell: (r) => <Fig label="On order">{r.coming + r.waiting ? n(r.coming + r.waiting) : "—"}</Fig> },
    { key: "order", header: "Restock", card: "badge", align: "right", cell: (r) => (r.order === 0 ? <Badge tone="ok">Enough</Badge> : canOrder
      ? <Link href={`/orders/po/new?item=${encodeURIComponent(r.code)}&qty=${r.order}`} className={btnSecondaryCls}>Order {n(r.order)} {r.uom}</Link>
      : <Badge tone="warn">{`Order ${n(r.order)} ${r.uom}`}</Badge>) },
  ];
  const t = useSort([...rows].sort((a, b) => Number(b.order > 0) - Number(a.order > 0) || (a.lasts ?? Infinity) - (b.lasts ?? Infinity) || a.code.localeCompare(b.code)), columns, sortBy, initialSort);
  return (
    <div>
      {rows.length > 1 && t.picker}
      <DataTable rows={t.sorted} rowId={(r) => r.itemId} columns={t.columns} sort={t.sort} caption="Consumables" labels={LABELS}
        empty={<p className="p-6 text-center text-sm text-ink-3">No consumables yet. Add them under Materials with the type Consumable.</p>} />
    </div>
  );
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import type { FormAction } from "@/lib/action-result";
import type { SortBy } from "@/lib/sort";
import { itemType } from "@/lib/item-types";
import { fmtDate } from "@/lib/plant-time";
import { amount, isBoughtStore, isPartsStore, LEVEL_FILTERS, levelBar, matchesStatus, needsAttention, SHELF_DAYS, shelfState, type ShelfItem, type ShelfState } from "@/lib/store-shelf";
import { SECTION_LABEL, sectionHref, storeDef, type StoreKey } from "@/lib/stores";
import { ScanSearch } from "@/components/scan-search";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useSort } from "@/components/use-sort";
import { cn } from "@/components/ui/cn";
import { StateTag, StoreItemPanel, type StockCan } from "./store-item-panel";

const LABELS = { selected: (k: number) => `${k} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const field = "min-h-12 rounded-[10px] border border-border-strong bg-surface px-3 text-[15px] text-ink";
const zone = (c: string) => `color-mix(in srgb, var(--${c}) 28%, var(--surface))`;

/** What is left once orders have taken theirs, on a bar from 0 to the maximum: red under the minimum, amber up to the reorder level, then green. */
function LevelBar({ i }: { i: ShelfItem }) {
  const b = levelBar(i);
  if (!b) return <span className="text-[13px] text-ink-3">No levels set</span>;
  return (
    <span className="block w-40" role="img" aria-label={`${amount(i.have - i.need)} left after orders; minimum ${amount(i.min)}, reorder at ${amount(i.rop)}, maximum ${amount(i.max)}`}>
      <span className="relative block h-2.5 rounded-[5px]" style={{ background: `linear-gradient(90deg, ${zone("danger")} 0 ${b.min}%, color-mix(in srgb, #E0A526 45%, var(--surface)) ${b.min}% ${b.rop}%, ${zone("ok")} ${b.rop}% 100%)` }}>
        <span className="absolute -inset-y-1 w-1 -translate-x-1/2 rounded-sm bg-ink ring-2 ring-surface" style={{ left: `${b.left}%` }} />
      </span>
      <span className="mt-1 flex justify-between text-xs tabular-nums text-ink-3"><span>min {amount(i.min)}</span><span>max {amount(i.max)}</span></span>
    </span>
  );
}

type Row = ShelfItem & { state: ShelfState };
const SORT: SortBy<Row> = {
  item: { of: (r) => r.code, first: "asc" },
  have: { of: (r) => r.have, first: "desc" },
  need: { of: (r) => r.need, first: "desc" },
  order: { of: (r) => r.order, first: "desc" },
  left: { of: (r) => (r.max > 0 ? (r.have - r.need) / r.max : null), first: "asc" },
  bin: { of: (r) => r.bins[0] ?? null, first: "asc" },
};

/** A store's stock: what needs attention first, then the rest. Search and filters work as you type; an item opens in a panel from the right. */
export function StoreStock({ store: storeKey, items, can, flag, start }: {
  store: StoreKey; items: ShelfItem[]; can: StockCan; flag: FormAction; start: { q: string; status: string; type: string };
}) {
  const store = storeDef(storeKey), kind = store.kind;
  const [q, setQ] = useState(start.q), [status, setStatus] = useState(start.status), [type, setType] = useState(start.type), [open, setOpen] = useState<string | null>(null);
  const rows: Row[] = items.map((i) => ({ ...i, state: shelfState(kind, i) }))
    .sort((a, b) => a.state.rank - b.state.rank || a.code.localeCompare(b.code, "en", { numeric: true }));
  const states = [...new Set(rows.map((r) => r.state.key))], types = [...new Set(rows.map((r) => r.category))];
  const text = q.trim().toLowerCase();
  const shown = rows.filter((r) => matchesStatus(status, r, r.state) && (!type || r.category === type)
    && (!text || [r.code, r.name, ...r.bins, ...r.lots].some((x) => x.toLowerCase().includes(text))));
  const bought = isBoughtStore(kind);

  const columns: Column<Row>[] = [
    { key: "item", header: "Item", card: "code", cell: (r) => <span className="flex flex-col font-sans md:py-2"><span className="font-semibold">{r.code}</span><span className="max-w-60 truncate text-[13px] font-normal text-ink-3">{r.name}</span></span> },
    { key: "status", header: "Status", card: "badge", cell: (r) => <StateTag s={r.state} /> },
    {
      key: "have", header: "In store", align: "right", card: "meta",
      cell: (r) => (
        <><span className="font-normal text-ink-3 md:hidden">In store </span><b className="font-semibold">{amount(r.have)}</b> <span className="text-[13px] text-ink-3">{r.uom}</span>
          {r.atQc > 0 && <span className="block text-[13px] font-normal text-ink-3">+{amount(r.atQc)} with QA</span>}
          {r.pdi > 0 && store.kind !== "WIP" && <span className="block text-[13px] font-normal text-warn-ink">{amount(r.pdi)} waiting for PDI</span>}</>
      ),
    },
    { key: "need", header: `Orders need, ${SHELF_DAYS} days`, align: "right", card: "meta", cell: (r) => <><span className="font-normal text-ink-3 md:hidden">Orders need </span>{amount(r.need)}</> },
    ...(bought ? [
      {
        key: "order", header: "On order", align: "right", cell: (r) => r.order > 0
          ? <>{amount(r.order)}<span className="block text-[13px] text-ink-3">{r.deliveries[0].due ? fmtDate(r.deliveries[0].due) : "no date"}{r.deliveries.length > 1 && `, +${r.deliveries.length - 1} more`}</span></> : "0",
      } as Column<Row>,
      { key: "left", header: "Left after orders", cell: (r) => <LevelBar i={r} /> } as Column<Row>,
    ] : []),
    {
      key: "bin", header: "Bin", cell: (r) => r.bins.length
        ? <Link href={`${sectionHref(storeKey, "bins")}&item=${encodeURIComponent(r.code)}`} onClick={(e) => e.stopPropagation()} className="font-medium text-accent hover:underline">{r.bins.slice(0, 2).join(", ")}{r.bins.length > 2 && ` +${r.bins.length - 2}`}</Link>
        : <span className="text-ink-3">{r.staged > 0 ? "In staging" : "None"}</span>,
    },
  ];
  const t = useSort(shown, columns, SORT);
  const urgent = t.sorted.filter((r) => needsAttention(r.state)), rest = t.sorted.filter((r) => !needsAttention(r.state));
  const item = open ? rows.find((r) => r.itemId === open) : undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2.5">
        <label className="relative min-w-0 flex-1 basis-64">
          <span className="sr-only">Search {store.name}</span>
          <Search size={18} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search item, lot or bin" autoComplete="off" className={cn(field, "w-full pl-10")} />
        </label>
        <ScanSearch mode="locate" title="Scan a lot, box or bin" hint="A bin label opens that bin; a lot tag or box label opens the bin it is in." />
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={cn(field, "max-sm:min-w-0 max-sm:flex-1 max-sm:basis-[40%]")}>
          <option value="">Any status</option>
          {[...new Set([...states, ...(status && !LEVEL_FILTERS.some((l) => l.key === status) ? [status] : [])])].map((s) => <option key={s} value={s}>{s}</option>)}
          {bought && <optgroup label="By stock level">{LEVEL_FILTERS.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}</optgroup>}
        </select>
        {types.length > 1 && (
          <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className={cn(field, "max-sm:min-w-0 max-sm:flex-1 max-sm:basis-[40%]")}>
            <option value="">Any type</option>{types.map((c) => <option key={c} value={c}>{itemType(c).name}</option>)}
          </select>
        )}
      </div>
      {shown.length === 0 ? (
        <div className="rounded-[10px] border border-line bg-surface p-5 text-[15px] text-ink-2">
          {items.length === 0 ? `Nothing is kept in the ${store.name.toLowerCase().replace(/^(wip|fg)/, (x) => x.toUpperCase())} yet.` : <>No item matches. <button type="button" onClick={() => { setQ(""); setStatus(""); setType(""); }} className="min-h-9 cursor-pointer font-semibold text-accent">Clear search and filters</button></>}
        </div>
      ) : (
        <div>
          {t.picker}
          <DataTable rows={[...urgent, ...rest]} rowId={(r) => r.itemId} columns={t.columns} sort={t.sort} caption={`${store.name}, ${SECTION_LABEL.stock.toLowerCase()}`} labels={LABELS} onOpen={(r) => setOpen(r.itemId)}
            groupOf={(r) => (needsAttention(r.state) ? "Needs attention" : urgent.length ? "Everything else" : isPartsStore(kind) || kind === "REGRIND" ? "In this store" : "All fine")} />
        </div>
      )}
      {item && <StoreItemPanel key={item.itemId} item={item} state={item.state} store={store} can={can} flag={flag} onClose={() => setOpen(null)} />}
    </div>
  );
}

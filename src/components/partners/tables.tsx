"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Phone } from "lucide-react";
import { Badge } from "@/components/ui";
import { DataTable, type Column } from "@/components/ui/data-table";
import { TypeTag } from "@/components/mrp-table";
import { ENOUGH_DELIVERIES, type OnTime, type Usual } from "@/lib/partner-stats";
import { rupees } from "@/lib/price-history";
import type { CustomerPart, CustomerRow, SupplierItem, SupplierRow } from "@/server/services/partners";
import { day, num, plural, shortRupees } from "./format";

// The lists and item tables of Customers & suppliers: a table on a laptop, cards on a phone, sorted in place. A row opens its page or
// its price panel.

const FIRST = 15; // rows shown before "Show all", so a long list doesn't bury what is under it
const LABELS = { selected: (n: number) => `${n} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };
const Muted = ({ children }: { children: React.ReactNode }) => <span className="text-ink-3">{children}</span>;
const None = () => <Muted>—</Muted>;
/** Shown only on a phone card, where there is no column header to say what the figure is. */
const On = ({ children }: { children: React.ReactNode }) => <span className="text-ink-3 md:hidden">{children} </span>;

type SortBy<T> = Record<string, { of: (r: T) => number | string | null; first: "asc" | "desc" }>;

function SortedTable<T extends object>({ rows, columns, sortBy, initial, caption, empty, rowId, hrefOf, more }: {
  rows: T[]; columns: Column<T>[]; sortBy: SortBy<T>; initial: string; caption: string; empty: string; rowId: (r: T) => string; hrefOf: (r: T) => string; more?: string;
}) {
  const router = useRouter();
  const [sort, setSort] = useState({ key: initial, dir: sortBy[initial].first });
  const [all, setAll] = useState(false);
  const cut = !!more && !all && rows.length > FIRST;
  const of = sortBy[sort.key].of;
  const sorted = [...rows].sort((a, b) => {
    const x = of(a), y = of(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // nothing to compare: always last
    const c = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return sort.dir === "asc" ? c : -c;
  });
  return (
    <>
      <label className="mb-2 flex items-center gap-2 text-sm text-ink-3 md:hidden">Sort by
        <select value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: sortBy[e.target.value].first })} className="min-h-11 flex-1 rounded-lg border border-border-strong bg-surface px-2 text-base text-ink">
          {columns.filter((c) => c.key in sortBy).map((c) => <option key={c.key} value={c.key}>{c.header}</option>)}
        </select>
      </label>
      <DataTable rows={cut ? sorted.slice(0, FIRST) : sorted} rowId={rowId} caption={caption} labels={LABELS} onOpen={(r) => router.push(hrefOf(r), { scroll: false })}
        columns={columns.map((c) => ({ ...c, sortable: c.key in sortBy }))}
        sort={{ ...sort, onSort: (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: sortBy[key].first })) }}
        empty={<p className="p-4 text-sm text-ink-3">{empty}</p>} />
      {more && rows.length > FIRST && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="mt-2 min-h-11 w-full cursor-pointer rounded-lg border border-border-strong bg-surface px-3 text-sm font-semibold md:min-h-9 md:w-auto">{all ? `Show the first ${FIRST}` : `Show all ${rows.length} ${more}`}</button>}
    </>
  );
}

function Call({ phone, name }: { phone: string | null; name: string }) {
  if (!phone) return <Muted>No phone yet</Muted>;
  return (
    <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} onClick={(e) => e.stopPropagation()} aria-label={`Call ${name} on ${phone}`}
      className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary-ink underline-offset-2 hover:underline md:min-h-8"><Phone size={14} aria-hidden />{phone}</a>
  );
}

/** "9 d", red when it is longer than agreed. Too few deliveries to go by: says how many. */
function UsualDays({ usual, agreed }: { usual: Usual; agreed: number }) {
  if (usual.days === null) return <Muted>No deliveries</Muted>;
  if (usual.deliveries < ENOUGH_DELIVERIES) return <Muted>{usual.days} d ({usual.deliveries} only)</Muted>;
  const over = usual.days - agreed;
  return <span className={over > 0 ? "font-semibold text-danger-ink" : "font-semibold text-ok-ink"}>{usual.days} d{over > 0 && <span className="ml-1 text-xs font-normal">+{over}</span>}</span>;
}

function OnTimeCell({ v }: { v: OnTime }) {
  if (v.pct === null) return <Muted>None due</Muted>;
  return <span title={`${v.onTime} of ${v.due} lines`}><b className={v.pct >= 80 ? "text-ok-ink" : v.pct >= 50 ? "text-warn-ink" : "text-danger-ink"}>{v.pct}%</b> <span className="text-xs text-ink-3">of {v.due}</span></span>;
}

const Name = ({ name, code, active }: { name: string; code: string; active: boolean }) => (
  <span className="flex min-w-0 flex-col md:max-w-72"><span className="truncate font-semibold" title={name}>{name}</span><span className="font-mono text-xs font-normal text-ink-3">{code}{!active && " · inactive"}</span></span>
);

export function SupplierTable({ rows, days, query }: { rows: SupplierRow[]; days: number; query: string }) {
  const columns: Column<SupplierRow>[] = [
    { key: "name", header: "Supplier", card: "title", cell: (r) => <Name {...r} /> },
    { key: "phone", header: "Phone", card: "meta", cell: (r) => <Call phone={r.phone} name={r.name} /> },
    { key: "items", header: "Supplies", card: "meta", cell: (r) => r.items.length ? <span title={r.items.join(", ")}>{plural(r.items.length, "item")}</span> : <Muted>Nothing listed</Muted> },
    { key: "agreed", header: "Agreed", card: "meta", align: "right", cell: (r) => <><On>Agreed</On>{r.agreedDays} d</> },
    { key: "usual", header: "Usually takes", card: "meta", align: "right", cell: (r) => <><On>Usually</On><UsualDays usual={r.usual} agreed={r.agreedDays} /></> },
    { key: "ontime", header: "On time", card: "meta", align: "right", cell: (r) => <><On>On time</On><OnTimeCell v={r.onTime} /></> },
    { key: "ordered", header: `Ordered, ${days} d`, card: "meta", align: "right", cell: (r) => r.orderedPos ? <><On>Ordered</On>{plural(r.orderedPos, "PO")}, {shortRupees(r.orderedValue)}</> : <><On>Ordered</On><None /></> },
    { key: "late", header: "Open POs", card: "badge", align: "right", cell: (r) => r.latePos ? <Badge tone="danger">{r.latePos} late of {r.openPos}</Badge> : r.openPos ? <Badge tone="info">{r.openPos} open</Badge> : <Muted>None</Muted> },
  ];
  const sortBy: SortBy<SupplierRow> = {
    name: { of: (r) => r.code, first: "asc" }, items: { of: (r) => r.items.length, first: "desc" }, agreed: { of: (r) => r.agreedDays, first: "desc" }, usual: { of: (r) => r.usual.days, first: "desc" },
    ontime: { of: (r) => r.onTime.pct, first: "asc" }, ordered: { of: (r) => r.orderedValue, first: "desc" }, late: { of: (r) => r.latePos * 1000 + r.openPos, first: "desc" },
  };
  return <SortedTable rows={rows} columns={columns} sortBy={sortBy} initial="name" caption="Suppliers" empty="No suppliers match." rowId={(r) => r.id} hrefOf={(r) => `/partners?${query}&id=${r.id}`} />;
}

export function CustomerTable({ rows, days, query }: { rows: CustomerRow[]; days: number; query: string }) {
  const columns: Column<CustomerRow>[] = [
    { key: "name", header: "Customer", card: "title", cell: (r) => <Name {...r} /> },
    { key: "phone", header: "Phone", card: "meta", cell: (r) => <Call phone={r.phone} name={r.name} /> },
    { key: "segment", header: "Segment", card: "meta", cell: (r) => (r.automotive ? "Automotive" : "Non-automotive") },
    { key: "toship", header: "Still to ship", card: "meta", align: "right", cell: (r) => <><On>To ship</On>{r.toShip ? num(r.toShip) : <None />}</> },
    { key: "overdue", header: "Overdue", card: "badge", align: "right", cell: (r) => r.overdueQty ? <Badge tone="danger">{num(r.overdueQty)} overdue</Badge> : <Badge tone="ok">None overdue</Badge> },
    { key: "next", header: "Next due", card: "meta", align: "right", cell: (r) => <><On>Next due</On>{r.nextDue ? day(r.nextDue) : <None />}</> },
    { key: "shipped", header: `Shipped, ${days} d`, card: "meta", align: "right", cell: (r) => <><On>Shipped</On>{r.shippedQty ? `${num(r.shippedQty)}, ${shortRupees(r.shippedValue)}` : <None />}</> },
    { key: "ontime", header: "On time", card: "meta", align: "right", cell: (r) => <><On>On time</On><OnTimeCell v={r.onTime} /></> },
  ];
  const sortBy: SortBy<CustomerRow> = {
    name: { of: (r) => r.code, first: "asc" }, toship: { of: (r) => r.toShip, first: "desc" }, overdue: { of: (r) => r.overdueQty, first: "desc" }, next: { of: (r) => r.nextDue, first: "asc" },
    shipped: { of: (r) => r.shippedValue, first: "desc" }, ontime: { of: (r) => r.onTime.pct, first: "asc" },
  };
  return <SortedTable rows={rows} columns={columns} sortBy={sortBy} initial="name" caption="Customers" empty="No customers match." rowId={(r) => r.id} hrefOf={(r) => `/partners?${query}&id=${r.id}`} />;
}

const ItemName = ({ code, name }: { code: string; name: string }) => <span className="flex min-w-0 flex-col md:max-w-64"><span className="font-mono text-[13px] font-semibold">{code}</span><span className="truncate text-xs font-normal text-ink-3" title={name}>{name}</span></span>;
const Waiting = ({ price }: { price: number }) => <span className="block text-xs font-semibold text-warn-ink">{rupees(price)} waiting for admin</span>;

export function SupplierItemsTable({ rows, days, agreed, href }: { rows: SupplierItem[]; days: number; agreed: number; href: string }) {
  const columns: Column<SupplierItem>[] = [
    { key: "code", header: "Item", card: "title", cell: (r) => <span className="flex items-center gap-2"><TypeTag category={r.category} /><ItemName code={r.code} name={r.name} /></span> },
    { key: "price", header: "Price", card: "badge", align: "right", cell: (r) => <span><b className="font-mono">{rupees(r.price)}</b> <span className="text-xs text-ink-3">/ {r.uom}</span>{r.waiting !== null ? <Waiting price={r.waiting} /> : r.priceSince && <span className="hidden text-xs text-ink-3 md:block">since {day(r.priceSince)}</span>}</span> },
    { key: "usual", header: "Usually takes", card: "meta", align: "right", cell: (r) => <><On>Usually</On><UsualDays usual={r.usual} agreed={agreed} /></> },
    { key: "last", header: "Last delivery", card: "meta", align: "right", cell: (r) => <><On>Last</On>{r.last ? <>{r.last.days} d <span className="text-xs text-ink-3">on {day(r.last.on)}</span></> : <None />}</> },
    { key: "ordered", header: `Ordered, ${days} d`, card: "meta", align: "right", cell: (r) => <><On>Ordered</On>{r.orderedQty ? <>{num(r.orderedQty)} {r.uom} <span className="text-xs text-ink-3">in {plural(r.orderedPos, "PO")}</span></> : <None />}</> },
    { key: "coming", header: "Still to come", card: "meta", align: "right", cell: (r) => <><On>To come</On>{r.toCome ? <>{num(r.toCome)} {r.uom} <span className={`text-xs ${r.late ? "font-semibold text-danger-ink" : "text-ink-3"}`}>{r.nextDue ? `${r.late ? "was due" : "due"} ${day(r.nextDue)}` : ""}</span></> : <None />}</> },
  ];
  const sortBy: SortBy<SupplierItem> = {
    code: { of: (r) => r.code, first: "asc" }, price: { of: (r) => r.price, first: "desc" }, usual: { of: (r) => r.usual.days, first: "desc" }, last: { of: (r) => r.last?.on ?? null, first: "desc" },
    ordered: { of: (r) => r.orderedQty || null, first: "desc" }, coming: { of: (r) => (r.toCome ? r.nextDue : null), first: "asc" },
  };
  return <SortedTable rows={rows} columns={columns} sortBy={sortBy} initial="code" more="items" caption="Items they supply" empty="No items listed for this supplier yet." rowId={(r) => r.itemId} hrefOf={(r) => `${href}&item=${r.itemId}`} />;
}

export function CustomerPartsTable({ rows, days, href }: { rows: CustomerPart[]; days: number; href: string }) {
  const columns: Column<CustomerPart>[] = [
    { key: "code", header: "Part", card: "title", cell: (r) => <ItemName code={r.code} name={r.name} /> },
    { key: "price", header: "We charge", card: "badge", align: "right", cell: (r) => <span>{r.price === null ? <Muted>No price</Muted> : <b className="font-mono">{rupees(r.price)}</b>}{r.waiting !== null ? <Waiting price={r.waiting} /> : r.price !== null && <span className="hidden text-xs text-ink-3 md:block">{r.ownPrice ? "own price" : "standard"}</span>}</span> },
    { key: "ordered", header: `Due, last ${days} d`, card: "meta", align: "right", cell: (r) => <><On>Due</On>{r.orderedQty ? num(r.orderedQty) : <None />}</> },
    { key: "shipped", header: `Shipped, ${days} d`, card: "meta", align: "right", cell: (r) => <><On>Shipped</On>{r.shippedQty ? num(r.shippedQty) : <None />}</> },
    { key: "toship", header: "Still to ship", card: "meta", align: "right", cell: (r) => <><On>To ship</On>{r.toShip ? num(r.toShip) : <None />}{r.overdueQty > 0 && <span className="ml-1 text-xs font-semibold text-danger-ink">{num(r.overdueQty)} overdue</span>}</> },
    { key: "next", header: "Next due", card: "meta", align: "right", cell: (r) => <><On>Next due</On>{r.nextDue ? day(r.nextDue) : <None />}</> },
    { key: "ready", header: "Packed, ready", card: "meta", align: "right", cell: (r) => <><On>Ready</On>{r.ready ? num(r.ready) : <None />}</> },
    { key: "last", header: "Last sent", card: "meta", align: "right", cell: (r) => <><On>Last sent</On>{r.last ? <>{num(r.last.qty)} <span className="text-xs text-ink-3">on {day(r.last.on)}</span></> : <None />}</> },
  ];
  const sortBy: SortBy<CustomerPart> = {
    code: { of: (r) => r.code, first: "asc" }, price: { of: (r) => r.price, first: "desc" }, ordered: { of: (r) => r.orderedQty || null, first: "desc" }, shipped: { of: (r) => r.shippedQty || null, first: "desc" },
    toship: { of: (r) => r.overdueQty * 1e9 + r.toShip || null, first: "desc" }, next: { of: (r) => r.nextDue, first: "asc" }, ready: { of: (r) => r.ready || null, first: "desc" }, last: { of: (r) => r.last?.on ?? null, first: "desc" },
  };
  return <SortedTable rows={rows} columns={columns} sortBy={sortBy} initial="toship" more="parts" caption="Parts they buy" empty="No parts ordered yet." rowId={(r) => r.itemId} hrefOf={(r) => `${href}&item=${r.itemId}`} />;
}

"use client";

import { Explain, ExplainField } from "@/components/info-tip";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { itemType, TYPE_GROUPS } from "@/lib/item-types";
import { addDays } from "@/lib/lead-time";
import { avgRupees } from "@/lib/price-history";
import { shortRupees } from "@/components/partners/format";
import type { ConsumableRow } from "@/server/services/consumables";
import type { OnOrder } from "@/server/services/stock-price";
import { ConsumablesTable } from "@/components/consumables-table";
import type { FormAction } from "@/lib/action-result";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Badge, Mono, PageHeader } from "@/components/ui";
import { CrumbTail } from "@/components/breadcrumbs";
import { RailLayout, type RailItem } from "@/components/side-rail";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useSort } from "@/components/use-sort";
import { ItemPlanPanel } from "@/components/item-plan-panel";
import { AskStorePanel } from "@/components/ask-store-panel";
import { Form } from "@/components/form";
import { WhyCell } from "@/components/why-needed";
import type { WhyUse } from "@/lib/mrp-why";
import { CreateOrdersPanel } from "@/components/create-orders-panel";

// Materials to buy (the MRP plan). Raw materials and products are two sections, because a product is made from raw materials: what to buy,
// all stock and consumables; and what to make and what is covered. They are listed in the left panel, with the order requests, a log, last. A row opens a panel with everything behind it; ticked rows become supplier orders, which the Store Incharge approves.

export interface SupplierOption { id: string; name: string; price: number; leadTimeDays: number }
export interface MatRow {
  itemId: string; code: string; name: string; uom: string; category: string;
  list: "buy" | "make" | "enough";
  have: number; onOrder: number; waiting: number; /** The part of `waiting` on the planner's requests, not ordered by the store yet. */ asked: number; inProduction: number; forStock: number; plannedDays: number; pendingQc: number;
  need: number; left: number; amount: number; safeLevel: number; policy: "KANBAN" | "ROP";
  needBy: string | null; // the first day it is needed (YYYY-MM-DD)
  next: { due: string; qty: number }[]; // a product's deliveries, earliest first
  options: SupplierOption[]; // who can supply it, cheapest first
  rejected: { reason: string; by: string | null } | null;
  why: WhyUse[]; // the planned jobs and customer orders behind the need, first due first
  avg: number | null; worth: number; unpriced: number; // what the stock in hand cost: average price, total, and how much of it has no price
  lastPaid: { price: number; on: string; supplier: string } | null;
}
export interface RequestRow {
  id: string; poNumber: string; supplier: string; status: "WAITING" | "REJECTED" | "APPROVED"; askedAt: string; askedBy: string | null;
  decidedAt: string | null; decidedBy: string | null; reason: string | null; value: number; lines: { itemId: string; code: string; qty: number; uom: string }[];
}
export interface MatCan { orders: boolean; planning: boolean; quality: boolean; bom: boolean; stock: boolean; masters: boolean; approve: boolean; /** May raise supplier orders; without it, items are asked for. */ order: boolean; /** May see what we pay. */ costs: boolean }
export interface AskedRow {
  id: string; number: string; at: string; by: string | null; part: string | null; parts: number | null;
  lines: { id: string; itemId: string; code: string; qty: number; uom: string; neededBy: string | null; status: "WAITING" | "ORDERED" | "REJECTED"; by: string | null; decidedAt: string | null; reason: string | null; po: { id: string; number: string; status: string; sent: boolean; accepted: boolean; due: string | null } | null }[];
}
export type MatTab = "asked" | "buy" | "stock" | "consumables" | "make" | "covered" | "requests";
const LISTS: { key: MatTab; label: string; title: string; group: string }[] = [
  { key: "asked", label: "Asked", title: "Requested by planner", group: "From the planner" }, { key: "buy", label: "To buy", title: "Suggested to buy", group: "Raw materials" }, { key: "stock", label: "Stock", title: "Stock", group: "Raw materials" },
  { key: "consumables", label: "Cons", title: "Consumables", group: "Raw materials" }, { key: "make", label: "To make", title: "To make", group: "Products" },
  { key: "covered", label: "Covered", title: "Covered", group: "Products" }, { key: "requests", label: "Requests", title: "Order requests", group: "Log" },
];
const HEADING: Record<MatTab, string> = { asked: "Requested by planner", buy: "Materials to buy", stock: "Raw material stock", consumables: "Consumables", make: "Products to make", covered: "Products covered", requests: "Order requests" };
const isProduct = (r: MatRow) => r.category === "FG";
const inList: Record<"buy" | "stock" | "make" | "covered", (r: MatRow) => boolean> = {
  buy: (r) => r.list === "buy", stock: (r) => !isProduct(r), make: (r) => r.list === "make", covered: (r) => isProduct(r) && r.list === "enough",
};
export interface Money { sent: OnOrder; waiting: OnOrder }

export const num = (v: number) => (Math.round(v * 10) / 10).toLocaleString("en-US");
export const money = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: v < 100 ? 2 : 0 })}`;
export const shortDay = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** The day to order by: the first need, less the supplier's delivery time. Nothing due means today. */
export function orderByOf(r: MatRow, s: SupplierOption | undefined, today: string) {
  if (!s) return null;
  const date = r.needBy ? addDays(r.needBy, -s.leadTimeDays) : today;
  return { date, late: date < today };
}

export function TypeTag({ category }: { category: string }) {
  const t = itemType(category);
  return <span title={t.name} className="inline-flex min-w-9 justify-center rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold text-white" style={{ background: t.color }}>{t.tag}</span>;
}

const PAGE = 50;
const fieldCls = `${inputCls} bg-surface font-normal`;
type ItemTab = Exclude<MatTab, "asked" | "requests" | "consumables">;
/** Lists of items; the other tabs draw themselves. */
const isItemTab = (t: MatTab): t is ItemTab => t !== "asked" && t !== "requests" && t !== "consumables";
/** For whoever raises the supplier orders: how many items the planner waits for, the list to order them from, and the log of requests. */
export interface PlannerRequests { items: number; list: React.ReactNode; log: React.ReactNode }
const EMPTY: Record<ItemTab, string> = {
  buy: "Nothing to buy. Stock and open orders cover the plan.",
  stock: "No raw materials yet. Add them under Materials.",
  make: "Nothing to make. Stock and the machine plan cover the orders.",
  covered: "No product with an open order is covered yet.",
};

/** The money in one line: what is in stock, what is already ordered, and what the plan still asks for (at the prices shown in the list). */
function MoneyTiles({ rows, money: m, period, priceOf, qtyOf }: { rows: MatRow[]; money: Money; period: string; priceOf: (r: MatRow) => number | null; qtyOf: (r: MatRow) => number }) {
  const items = (n: number) => `${n.toLocaleString("en-IN")} item${n === 1 ? "" : "s"}`;
  const stock = rows.filter((r) => r.worth > 0), buy = rows.filter((r) => r.list === "buy"), noPrice = buy.filter((r) => priceOf(r) === null).length;
  const tiles: [string, number, string][] = [
    ["Stock in hand", stock.reduce((a, r) => a + r.worth, 0), `${items(stock.length)}, at what we paid`],
    ["Ordered, not yet received", m.sent.value, `${items(m.sent.items)} on ${m.sent.orders} order${m.sent.orders === 1 ? "" : "s"}${m.waiting.orders ? `. ${shortRupees(m.waiting.value)} more waiting for approval` : ""}`],
    [`Still to buy, ${period}`, buy.reduce((a, r) => a + qtyOf(r) * (priceOf(r) ?? 0), 0), `${items(buy.length)}, estimate${noPrice ? `. ${noPrice} without a price not counted` : ""}`],
  ];
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      {tiles.map(([label, value, note]) => (
        <div key={label} className="rounded-[10px] border border-line bg-surface px-4 py-3">
          <dt className="text-[13px] font-medium text-ink-2">{label} <Explain word={label} /></dt>
          <dd className="font-display text-2xl font-bold tabular-nums">{shortRupees(value)}</dd>
          <dd className="text-xs text-ink-3">{note}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MrpWorkspace({ planner = null, rows, requests, asks, takeBack, consumables, money: onOrder, horizonDays, scrapPct, presets, can, today, initialTab, initialType, initialOpen, action, headline, download, notice, folded }: {
  /** Null for someone who asks instead of buying. */ planner?: PlannerRequests | null;
  rows: MatRow[]; requests: RequestRow[]; consumables: ConsumableRow[]; money: Money; horizonDays: number; scrapPct: number; presets: readonly { days: number; label: string }[]; can: MatCan; today: string;
  asks: AskedRow[]; takeBack: FormAction; initialTab: MatTab; initialType: string; initialOpen?: string; action: FormAction;
  headline: string; download: React.ReactNode; notice: React.ReactNode; /** The left panel starts folded. */ folded: boolean;
}) {
  const [tab, setTab] = useState<MatTab>(initialTab);
  const [type, setType] = useState(initialType);
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(initialOpen ?? null);
  const [fromId, setFromId] = useState<string | null>(null); // the product a material was opened from
  const [ordering, setOrdering] = useState<string[] | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});       // the planner's own quantity, per item
  const [pick, setPick] = useState<Record<string, string>>({});     // the chosen supplier, per item; the cheapest until changed
  const byId = useMemo(() => new Map(rows.map((r) => [r.itemId, r])), [rows]);

  // Keep the address in step (without navigating) so a reload or a shared link opens the same list.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (tab === "buy" && !planner) url.searchParams.delete("tab"); else url.searchParams.set("tab", tab);
    if (type === "all") url.searchParams.delete("type"); else url.searchParams.set("type", type);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [tab, type, planner]);

  const closePanels = useCallback(() => { setOpenId(null); setFromId(null); setOrdering(null); }, []);
  const panelOpen = openId !== null || ordering !== null;
  useEffect(() => {
    if (!panelOpen) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") closePanels(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [panelOpen, closePanels]);

  const supplierOf = (r: MatRow) => r.options.find((o) => o.id === pick[r.itemId]) ?? r.options[0];
  const qtyOf = (r: MatRow) => qty[r.itemId] ?? String(r.amount);
  const show = (t: MatTab) => { setTab(t); setType("all"); setLimit(PAGE); };

  const count = (t: MatTab) => (t === "asked" ? planner?.items ?? 0 : t === "consumables" ? consumables.filter((c) => c.order > 0).length : t === "requests" ? requests.filter((r) => r.status !== "APPROVED").length + asks.filter((a) => a.lines.some((l) => l.status !== "ORDERED")).length : rows.filter(inList[t]).length);
  const words = q.trim().toLowerCase();
  const inTab = isItemTab(tab) ? rows.filter(inList[tab]) : [];
  const types = TYPE_GROUPS.filter((g) => g.key === type || inTab.some((r) => itemType(r.category).group === g.key));
  const found = inTab.filter((r) => (type === "all" || itemType(r.category).group === type) && (!words || `${r.code} ${r.name}`.toLowerCase().includes(words)));

  const item: Column<MatRow> = {
    key: "item", header: "Item", card: "title",
    cell: (r) => (
      <span className="flex items-center gap-2.5 py-1.5">
        <TypeTag category={r.category} />
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">{r.code}</span>
          <span className="max-w-80 truncate text-xs font-normal text-ink-3">{r.name}</span>
          {r.rejected && <span className="max-w-80 truncate text-xs font-semibold text-danger-ink">Rejected: {r.rejected.reason}</span>}
        </span>
      </span>
    ),
  };
  const figure = (key: string, header: string, value: (r: MatRow) => React.ReactNode): Column<MatRow> => ({
    key, header, align: "right", card: "meta", cell: (r) => <><span className="text-ink-3 md:hidden">{header} </span>{value(r)}</>,
  });
  const unit = (r: MatRow) => <span className="text-xs font-normal text-ink-3"> {r.uom}</span>;
  const qtyU = (r: MatRow, v: number) => <>{num(v)}{unit(r)}</>;
  const have = figure("have", "Have", (r) => qtyU(r, r.have));
  const need = figure("need", "Need", (r) => qtyU(r, r.need));
  const small = (t: string) => <span className="text-xs text-ink-3 md:block"> {t}</span>;
  const avg = figure("avg", "Average price", (r) => (r.avg === null ? <span className="text-ink-3">—</span> : avgRupees(r.avg)));
  const worth = figure("worth", "Stock value", (r) => (r.worth > 0 ? shortRupees(r.worth) : <span className="text-ink-3">—</span>));
  const lastPaid = figure("last", "Last price", (r) => (!r.lastPaid ? <span className="text-ink-3">—</span> : <>{avgRupees(r.lastPaid.price)}{small(shortDay(r.lastPaid.on))}</>));
  const costly = can.costs ? [lastPaid, avg, worth] : [];
  const amount = (header: string) => figure("amount", header, (r) => <><b>{num(Number(qtyOf(r)) || 0)}</b>{unit(r)}</>);
  const neededBy: Column<MatRow> = {
    key: "by", header: "Needed by", card: "badge",
    cell: (r) => (!r.needBy ? "—" : r.needBy < today ? <span className="inline-flex items-center gap-2">{shortDay(r.needBy)}<Badge tone="danger">Late</Badge></span> : shortDay(r.needBy)),
  };
  const why: Column<MatRow> = {
    key: "why", header: "Why", card: "meta",
    cell: (r) => <WhyCell uses={r.why} today={today} onMore={() => { setFromId(null); setOpenId(r.itemId); }} none={r.left < r.safeLevel ? `Below the safe level of ${num(r.safeLevel)} ${r.uom}. No order needs it.` : "Down to the reorder level. No order needs it."} />,
  };
  const deliveries: Column<MatRow> = {
    key: "next", header: "Next deliveries", card: "meta",
    cell: (r) => (
      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[13px]">
        {r.next.slice(0, 3).map((d, i) => <span key={i} className="whitespace-nowrap"><span className={d.due < today ? "font-semibold text-danger-ink" : "text-ink-3"}>{shortDay(d.due)}</span> {qtyU(r, d.qty)}</span>)}
        {r.next.length > 3 && <span className="text-ink-3">{r.next.length - 3} more</span>}
      </span>
    ),
  };
  const columns: Record<ItemTab, Column<MatRow>[]> = {
    buy: [item, why, have, need, figure("asked", "Requested by planner", (r) => <>{r.asked > 0 ? qtyU(r, r.asked) : <span className="text-ink-3">—</span>}{r.onOrder + r.waiting - r.asked > 0 && small(`+ ${num(r.onOrder + r.waiting - r.asked)} on order`)}</>), amount("Buy"), {
      key: "by", header: "Order by", card: "badge",
      cell: (r) => {
        const by = orderByOf(r, supplierOf(r), today);
        if (!by) return <Badge tone="danger">{can.costs ? "No supplier price" : "No supplier yet"}</Badge>;
        return by.late ? <span className="inline-flex items-center gap-2"><span className="hidden md:inline">{shortDay(by.date)}</span><Badge tone="danger">Late</Badge></span> : by.date === today ? "Today" : shortDay(by.date);
      },
    }, ...costly],
    make: [item, have, need, amount("Make"), deliveries, neededBy],
    covered: [item, have, figure("made", "On the plan", (r) => <>{qtyU(r, r.inProduction)}{r.forStock > 0 && <span className="block text-xs font-normal text-ink-3">+ {num(r.forStock)} {r.uom} for stock</span>}</>), need, figure("left", "Left", (r) => qtyU(r, r.left)), deliveries],
    stock: [item, have, figure("coming", "Coming", (r) => (r.onOrder + r.waiting > 0 ? qtyU(r, r.onOrder + r.waiting) : <span className="text-ink-3">—</span>)), need, figure("left", "Left", (r) => <span className={r.left < 0 ? "font-semibold text-danger-ink" : ""}>{num(r.left)}{unit(r)}</span>), ...costly, {
      key: "note", header: "Status", card: "badge", cell: (r) => (r.list === "buy" ? <Badge tone="danger">Buy {num(r.amount)} {r.uom}</Badge> : r.waiting > 0 ? <Badge tone="warn">Asked for</Badge> : r.left < 0 ? <Badge tone="warn">Short</Badge> : r.onOrder > 0 ? <Badge tone="info">On the way</Badge> : <Badge tone="ok">Enough</Badge>),
    }],
  };

  const dueOf = (r: MatRow) => (tab === "buy" ? orderByOf(r, supplierOf(r), today)?.date ?? null : r.needBy);
  const { sorted, columns: cols, picker, sort } = useSort<MatRow>(found, isItemTab(tab) ? columns[tab] : [], {
    item: { of: (r) => r.code, first: "asc" }, why: { of: (r) => r.why[0]?.due ?? null, first: "asc" }, have: { of: (r) => r.have, first: "desc" }, avg: { of: (r) => r.avg, first: "desc" }, last: { of: (r) => r.lastPaid?.price ?? null, first: "desc" },
    worth: { of: (r) => r.worth || null, first: "desc" }, need: { of: (r) => r.need, first: "desc" }, asked: { of: (r) => r.asked, first: "desc" }, amount: { of: (r) => Number(qtyOf(r)) || 0, first: "desc" }, left: { of: (r) => r.left, first: "asc" }, coming: { of: (r) => r.onOrder + r.waiting, first: "desc" }, made: { of: (r) => r.inProduction, first: "desc" }, note: { of: (r) => (r.list === "buy" ? 0 : r.left < 0 ? 1 : r.waiting > 0 ? 2 : r.onOrder > 0 ? 3 : 4), first: "asc" }, by: { of: dueOf, first: "asc" },
  });

  const again = (ids: string[]) => { show("buy"); setOrdering(ids); };
  const opened = openId ? byId.get(openId) : undefined;

  const note = (t: MatTab): Pick<RailItem, "note" | "urgent" | "badge"> => {
    const n = count(t);
    if (t === "asked") return n > 0 ? { note: "Waiting for you to order", urgent: true, badge: n } : { note: "Nothing waiting" };
    if (t === "buy") return n > 0 ? { note: "To order", urgent: true, badge: n } : { note: "Nothing to buy" };
    if (t === "consumables") return { note: n > 0 ? "Running low" : "None running low" };
    if (t === "requests") return { note: n > 0 ? "Not ordered yet" : "None waiting" };
    return { note: { stock: "Everything we keep", make: "Not on the plan yet", covered: "By stock and the plan" }[t] };
  };

  // The requests come first for whoever orders them; the planner has them last, as a log.
  const log = LISTS.find((l) => l.key === "requests")!;
  const lists = planner ? LISTS.flatMap((l) => (l.key === "asked" ? [l, { ...log, title: "Request log", group: l.group }] : l === log ? [] : [l])) : LISTS.filter((l) => l.key !== "asked");
  const title = lists.find((l) => l.key === tab)!.title;

  return (
    <RailLayout name="Materials to buy" open={tab} folded={folded} onPick={(k) => show(k as MatTab)} items={lists.map((l) => ({ ...l, count: count(l.key), ...note(l.key) }))}>
      <CrumbTail items={[{ label: title, tab: true }]} />
      <PageHeader title={planner && tab === "requests" ? title : HEADING[tab]} subtitle={tab === "buy" ? headline : tab === "asked" ? "Added up per item. Choose the supplier and raise the orders." : undefined} right={download} />
      {notice}
      {can.costs && tab !== "asked" && tab !== "requests" && <MoneyTiles rows={rows} money={onOrder} period={presets.find((p) => p.days === horizonDays)?.label.toLowerCase() ?? `next ${horizonDays} days`}
        priceOf={(r) => supplierOf(r)?.price ?? r.lastPaid?.price ?? null} qtyOf={(r) => Number(qtyOf(r)) || 0} />}

      {tab === "asked" ? planner?.list : tab === "requests" ? (
        <div className="space-y-4">
          {planner ? planner.log : (asks.length > 0 || requests.length === 0) && <Asked rows={asks} can={can} canAskAgain={(id) => byId.get(id)?.list === "buy"} onAgain={again} takeBack={takeBack} />}
          {requests.length > 0 && <section className="space-y-2">{asks.length > 0 && <h3 className="text-[15px] font-semibold">Supplier orders that needed approval</h3>}<Requests rows={requests} can={can} canAskAgain={(id) => byId.get(id)?.list === "buy"} onAgain={again} /></section>}
        </div>
      ) : tab === "consumables" ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">The store incharge buys these, from how much is used each day.</p>
          <ConsumablesTable rows={consumables} canOrder={false} />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-52 flex-1 text-[13px] font-semibold">Search
              <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Item code or name" className={fieldCls} />
            </label>
            {tab !== "make" && tab !== "covered" && <label className="min-w-44 text-[13px] font-semibold">Type
              <select value={type} onChange={(e) => { setType(e.target.value); setLimit(PAGE); }} className={fieldCls}>
                <option value="all">All types</option>
                {types.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
              </select>
            </label>}
            <PlanFor horizonDays={horizonDays} scrapPct={scrapPct} presets={presets} keep={`${tab === "buy" ? "" : `&tab=${tab}`}${type === "all" ? "" : `&type=${type}`}`} />
          </div>

          {found.length > 1 && picker}
          {tab === "buy" && <Requested rows={rows.filter((r) => r.asked > 0 && r.list !== "buy")} onLog={() => show(planner ? "asked" : "requests")} />}
          <DataTable
            key={tab} rows={sorted.slice(0, limit)} rowId={(r) => r.itemId} columns={cols} sort={sort} caption={{ buy: "Materials to buy", stock: "Raw material stock", make: "Products to make", covered: "Products covered by stock and the plan" }[tab]}
            onOpen={(r) => { setFromId(null); setOpenId(r.itemId); }} selectable={tab === "buy" && found.length > 0}
            bulk={[{ label: can.order ? "Create orders" : "Ask the store to order", primary: true, onRun: (ids) => setOrdering(ids) }]}
            labels={{ selected: (n) => `${n} item${n === 1 ? "" : "s"} selected`, clear: "Clear", selectAll: "Select every item shown", selectRow: (id) => `Select ${byId.get(id)?.code ?? "item"}` }}
            empty={<p className="p-6 text-center text-sm text-ink-3">{inTab.length === 0 ? EMPTY[tab] : "No items match your search."}</p>}
            footer={found.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-sm text-ink-3">
                <span>Showing {Math.min(limit, found.length)} of {found.length}</span>
                {found.length > limit && <button type="button" onClick={() => setLimit((n) => n + PAGE)} className={btnSecondaryCls}>Show more</button>}
              </div>
            )}
          />
        </>
      )}

      {opened && (
        <ItemPlanPanel
          key={opened.itemId} row={opened} components={byId} horizonDays={horizonDays} scrapPct={scrapPct} today={today} can={can} supplierId={supplierOf(opened)?.id ?? null} qty={qtyOf(opened)}
          onSupplier={(id) => setPick((p) => ({ ...p, [opened.itemId]: id }))} onQty={(v) => setQty((s) => ({ ...s, [opened.itemId]: v }))}
          onClose={closePanels} onOrder={() => { setOpenId(null); setOrdering([opened.itemId]); }}
          onOpenItem={(id) => { setFromId(opened.itemId); setOpenId(id); }} onOrderItems={(ids) => { setOpenId(null); setOrdering(ids); }}
          back={fromId && fromId !== opened.itemId && byId.get(fromId) ? { code: byId.get(fromId)!.code, go: () => { setOpenId(fromId); setFromId(null); } } : undefined}
        />
      )}
      {ordering && !can.order && (
        <AskStorePanel key={ordering.join()} today={today} action={async (data) => { const r = await action(data); if (!r) closePanels(); return r; }} onClose={closePanels} hidden={{ horizon: String(horizonDays), scrap: String(scrapPct), type }}
          rows={ordering.flatMap((id) => { const r = byId.get(id); return r && r.list === "buy" ? [{ itemId: id, code: r.code, name: r.name, uom: r.uom, qty: qtyOf(r), neededBy: r.needBy, figures: [{ label: "Need", value: num(r.need) }, { label: "Have", value: num(r.have) }, { label: "Ordered or asked for", value: num(r.onOrder + r.waiting) }, { label: "Safe level", value: num(r.safeLevel) }] }] : []; })} />
      )}
      {ordering && can.order && (
        <CreateOrdersPanel
          rows={ordering.flatMap((id) => { const r = byId.get(id); return r && r.list === "buy" ? [r] : []; })} today={today} needsApproval={!can.approve} action={action} onClose={closePanels}
          supplierOf={supplierOf} qtyOf={qtyOf} onQty={(id, v) => setQty((s) => ({ ...s, [id]: v }))} onRemove={(id) => setOrdering((o) => o && o.filter((x) => x !== id))} hidden={{ horizon: String(horizonDays), scrap: String(scrapPct), type }}
        />
      )}
    </RailLayout>
  );
}

/** How far ahead to plan. The reject allowance sits behind "Change" because it is rarely touched. */
function PlanFor({ horizonDays, scrapPct, presets, keep }: { horizonDays: number; scrapPct: number; presets: readonly { days: number; label: string }[]; keep: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const preset = presets.some((p) => p.days === horizonDays);
  const [more, setMore] = useState(false);
  const [days, setDays] = useState(String(horizonDays));
  const [allow, setAllow] = useState(String(scrapPct));
  const go = (d: number, s: number) => {
    if (!(d >= 7 && d <= 365) || !(s >= 0 && s <= 50)) return;
    start(() => router.replace(`/mrp?horizon=${Math.round(d)}${s !== 2 ? `&scrap=${s}` : ""}${keep}`, { scroll: false }));
  };
  return (
    <>
      <ExplainField word="Plan for"><label className="min-w-44 text-[13px] font-semibold">Plan for
        <select value={more ? "more" : String(horizonDays)} disabled={busy} className={fieldCls}
          onChange={(e) => { if (e.target.value === "more") setMore(true); else { setMore(false); go(Number(e.target.value), scrapPct); } }}>
          {presets.map((p) => <option key={p.days} value={p.days}>{p.label}</option>)}
          {!preset && <option value={horizonDays}>Next {horizonDays} days</option>}
          <option value="more">More options…</option>
        </select>
      </label></ExplainField>
      {more && (
        <form onSubmit={(e) => { e.preventDefault(); go(Number(days), Number(allow)); }} className="flex basis-full flex-wrap items-end gap-3 rounded-[10px] border border-line bg-surface p-3">
          <label className="text-[13px] font-semibold">Days to plan for
            <input type="number" min="7" max="365" required value={days} onChange={(e) => setDays(e.target.value)} className={fieldCls} />
          </label>
          <ExplainField word="Extra % for rejected parts"><label className="text-[13px] font-semibold">Extra % for rejected parts
            <input type="number" min="0" max="50" step="any" required value={allow} onChange={(e) => setAllow(e.target.value)} className={fieldCls} />
          </label></ExplainField>
          <button className={btnCls} disabled={busy}>{busy ? "Updating…" : "Update"}</button>
        </form>
      )}
      <span role="status" className="sr-only">{busy ? "Updating the list" : ""}</span>
    </>
  );
}

const STATUS = { WAITING: { tone: "warn", label: "Waiting for approval" }, REJECTED: { tone: "danger", label: "Rejected" }, APPROVED: { tone: "ok", label: "Approved" } } as const;

/** Where an item that was asked for stands, up to the supplier's delivery date. */
export function askStage(l: AskedRow["lines"][number]): [string, "warn" | "danger" | "info" | "ok" | "neutral"] {
  if (l.status === "WAITING") return ["Waiting for the store to order", "warn"];
  if (l.status === "REJECTED") return ["Rejected", "danger"];
  if (!l.po) return ["Ordered", "info"];
  if (l.po.status === "PENDING_APPROVAL") return ["Ordered, waiting for approval", "warn"];
  if (l.po.status === "REJECTED" || l.po.status === "CANCELLED") return ["The order was cancelled", "danger"];
  if (l.po.status === "CLOSED") return ["Received", "ok"];
  if (l.po.accepted) return [l.po.due ? `Coming ${shortDay(l.po.due)}` : "Accepted by the supplier", "ok"];
  return [l.po.sent ? "Sent, not accepted yet" : "Ordered, not sent yet", "info"];
}

/** Items the planner has requested in full: nothing more to buy, so they are off the list, but still waiting for the store. */
function Requested({ rows, onLog }: { rows: MatRow[]; onLog: () => void }) {
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 rounded-[10px] border border-line bg-surface px-4 py-3 text-sm">
      <div><h3 className="font-semibold">Already requested by the planner, waiting for the store to order</h3>
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-ink-2">{rows.map((r) => <span key={r.itemId}><b className="font-semibold text-ink">{r.code}</b> {num(r.asked)} {r.uom}</span>)}</p></div>
      <button type="button" onClick={onLog} className="min-h-9 cursor-pointer font-semibold text-accent">See the requests</button>
    </section>
  );
}

/** What was asked for, item by item, and what became of it. */
function Asked({ rows, can, canAskAgain, onAgain, takeBack }: { rows: AskedRow[]; can: MatCan; canAskAgain: (itemId: string) => boolean; onAgain: (itemIds: string[]) => void; takeBack: FormAction }) {
  if (rows.length === 0) return <p className="rounded-[10px] border border-line bg-surface p-6 text-center text-sm text-ink-3">Nothing asked for yet. Select items under Suggested to buy, or ask from a part on the machine plan.</p>;
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
      {rows.map((r) => (
        <li key={r.id} className="space-y-2 p-4">
          <p className="text-sm"><Mono className="font-semibold">{r.number}</Mono> <span className="font-semibold">{r.part ? `${r.parts ? `${num(r.parts)} ` : ""}${r.part}` : "From Materials to buy"}</span><span className="block text-xs text-ink-3">Asked {shortDay(r.at)}{r.by ? ` by ${r.by}` : ""}</span></p>
          <ul className="space-y-1.5">
            {r.lines.map((l) => {
              const [text, tone] = askStage(l);
              return (
                <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                  <span className="min-w-52"><b className="font-semibold">{l.code}</b> {num(l.qty)} {l.uom}{l.neededBy && <span className="text-ink-3">, needed by {shortDay(l.neededBy)}</span>}</span>
                  <Badge tone={tone}>{text}</Badge>
                  {l.po && (can.orders ? <Link href={`/purchase/${l.po.id}`} className="font-mono font-semibold text-accent">{l.po.number}</Link> : <Mono>{l.po.number}</Mono>)}
                  {l.status === "WAITING" && !can.order && <Form action={takeBack}><input type="hidden" name="line" value={l.id} /><button className="min-h-8 cursor-pointer font-semibold text-accent">Take back</button></Form>}
                  {l.status === "REJECTED" && <span className="basis-full text-danger-ink [overflow-wrap:anywhere]">{l.by ? `${l.by}: ` : ""}{l.reason}{canAskAgain(l.itemId) && <button type="button" onClick={() => onAgain([l.itemId])} className="ml-2 min-h-8 cursor-pointer font-semibold underline">Change and ask again</button>}</span>}
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** Orders the planner asked for: still waiting, rejected (with the store incharge's reason) or approved in the last 30 days. */
function Requests({ rows, can, canAskAgain, onAgain }: { rows: RequestRow[]; can: MatCan; canAskAgain: (itemId: string) => boolean; onAgain: (itemIds: string[]) => void }) {
  if (rows.length === 0) return <p className="rounded-[10px] border border-line bg-surface p-6 text-center text-sm text-ink-3">No order requests yet. Select items under Suggested to buy and create an order.</p>;
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
      {rows.map((r) => {
        const retry = r.status === "REJECTED" ? r.lines.map((l) => l.itemId).filter(canAskAgain) : [];
        return (
          <li key={r.id} className="space-y-2 p-4">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
              <span className="text-sm">
                {can.orders ? <Link href={`/purchase/${r.id}`} className="font-mono font-semibold text-accent">{r.poNumber}</Link> : <Mono className="font-semibold">{r.poNumber}</Mono>} <span className="font-semibold">{r.supplier}</span>
                <span className="block text-xs text-ink-3">Asked {shortDay(r.askedAt)}{r.askedBy ? ` by ${r.askedBy}` : ""}{can.costs && `, ${money(r.value)}`}</span>
              </span>
              <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
            </div>
            <p className="text-[13px] text-ink-2">{r.lines.map((l) => `${l.code} ${num(l.qty)} ${l.uom}`).join(", ")}</p>
            {r.status === "REJECTED" && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-danger-bg px-3 py-2.5 text-sm text-danger-ink">
                <span className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]"><strong>Reason:</strong> {r.reason ?? "No reason was given."}{r.decidedBy && <span className="block text-xs">{r.decidedBy}{r.decidedAt ? `, ${shortDay(r.decidedAt)}` : ""}</span>}</span>
                {retry.length > 0 && <button type="button" onClick={() => onAgain(retry)} className={btnSecondaryCls}>Change and ask again</button>}
              </div>
            )}
            {r.status === "APPROVED" && r.decidedAt && <p className="text-xs text-ink-3">Approved {shortDay(r.decidedAt)}{r.decidedBy ? ` by ${r.decidedBy}` : ""}</p>}
          </li>
        );
      })}
    </ul>
  );
}

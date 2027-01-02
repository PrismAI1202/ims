import Link from "next/link";
import { ArrowRight, PackagePlus, Printer } from "lucide-react";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { href, matches } from "@/lib/url";
import { fmtDate } from "@/lib/plant-time";
import { CrumbTail } from "@/components/breadcrumbs";
import { RailFrame } from "@/components/rail-frame";
import type { RailItem } from "@/components/side-rail";
import { Flash } from "@/components/flash";
import { BoxPanel, boxPo, UseStockPanel } from "@/components/fg/box-panels";
import { PackPanel } from "@/components/fg/pack-panel";
import { num, plural } from "@/components/partners/format";
import { SearchBar } from "@/components/search-bar";
import { Badge, Chips, DataTable, headerBtnCls, PageHeader } from "@/components/ui";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { BOX_FILTERS, BOXES_PAGE, boxDetail, boxState, fgOverview, findBoxes, packPart, type BoxFilter, type FgOrder, type QaLot } from "@/server/services/fg-view";
import { changeBoxPo, giveStock, pack } from "./actions";
import { CratesTab } from "./tabs/crates";
import { db } from "@/server/db";
import { workOfFg } from "@/server/services/work-counts";
import { dispatchBoard, LINE_STATE, type BoardCustomer } from "@/lib/dispatch-board";

export const instant = false;

const VIEWS = ["dispatch", "pack", "qa", "hold", "ready", "stock", "boxes", "crates"] as const;
type View = (typeof VIEWS)[number];
const SHOWN = 100; // of a long list; search reaches the rest
const STATES = { now: "Pack now", come: "Waiting for parts", qa: "Waiting for PDI", all: "All open orders" } as const;
type State = keyof typeof STATES;

/**
 * Finished goods, order by order, in the order the work goes: what QA still has to check, what to pack next for which PO, what can go on a truck, boxes kept for stock, and
 * every box with its label. The figures come from services/fg-view.ts. Loading a truck stays on Dispatch, under Orders.
 */
export default async function FgPage({ searchParams }: {
  searchParams: Promise<{ error?: string; ok?: string; q?: string; view?: string; tab?: string; show?: string; page?: string; panel?: string; order?: string; part?: string; box?: string; print?: string }>;
}) {
  const user = await requireView("fg");
  const sp = await searchParams, q = sp.q?.trim() || undefined;
  const packer = can(user, "fg.pack"), crates = can(user, "crates.manage"), dispatcher = can(user, "dispatch.manage") && canView(user, "orders");
  const asked = sp.tab === "crates" ? "crates" : VIEWS.find((v) => v === sp.view);
  // Whoever loads trucks opens on Dispatch: customer by customer, what can go now and what still waits.
  const view: View = asked === "crates" ? (crates ? "crates" : "pack") : asked ?? (dispatcher ? "dispatch" : packer ? "pack" : crates ? "crates" : "pack");
  const state: State = sp.show === "come" || sp.show === "qa" || sp.show === "all" ? sp.show : "now";
  const filter: BoxFilter = (Object.keys(BOX_FILTERS) as BoxFilter[]).find((k) => k === sp.show) ?? "all", pageNo = Math.max(1, Math.floor(Number(sp.page)) || 1);

  const data = await fgOverview(), { orders, today } = data;
  const board = dispatchBoard(orders, today, sp.show === "ready" || sp.show === "pending" ? sp.show : "all");
  const allBoard = sp.show === "ready" || sp.show === "pending" ? dispatchBoard(orders, today) : board;
  const loading = view === "dispatch" ? await db.dispatch.findMany({ where: { status: "LOADING" }, orderBy: { createdAt: "asc" }, select: { id: true, dcNumber: true, customerId: true, _count: { select: { boxes: true } } } }) : [];
  const [boxes, box, part] = await Promise.all([
    view === "boxes" ? findBoxes({ q, filter, page: pageNo }) : null, sp.box ? boxDetail(sp.box) : null,
    packer && sp.panel === "pack" && (sp.part || sp.order) ? packPart(sp.part ?? orders.find((o) => o.id === sp.order)?.fgItemId ?? "") : null,
  ]);
  const ready = orders.filter((o) => o.state === "ready"), toPack = orders.filter((o) => o.state === "pack");
  const byState: Record<State, FgOrder[]> = { now: toPack, come: orders.filter((o) => o.state === "come"), qa: orders.filter((o) => o.state === "qa"), all: orders.filter((o) => o.state !== "ready") };
  const hit = (o: FgOrder) => matches(q, o.po, o.customer, o.code, o.name);
  const here = href("/fg", { view, show: sp.show, q, page: sp.page });
  const late = (xs: FgOrder[]) => xs.filter((o) => o.due < today).length;
  const lots = (n: number) => plural(n, "lot");
  const lateLots = data.waiting.filter((l) => l.due && l.due < today).length;
  const readyCustomers = allBoard.filter((c) => c.readyParts > 0), readyParts = readyCustomers.reduce((a, c) => a + c.readyParts, 0);
  const work = await workOfFg(user, undefined, data);
  const rail: (RailItem & { key: View })[] = [
    { key: "dispatch", label: "To load", title: "Dispatch by customer", count: readyCustomers.length, badge: work.load, note: readyParts ? `${num(readyParts)} parts ready to load` : "Nothing is ready yet" },
    { key: "qa", label: "PDI", title: "Waiting for PDI", count: data.waiting.length, note: data.waiting.length ? lateLots ? `${lots(lateLots)} for overdue orders` : `${num(sumQty(data.waiting))} parts` : "Nothing to sample", urgent: lateLots > 0 },
    { key: "pack", label: "To pack", title: "Orders to pack", count: toPack.length, badge: work.pack, note: toPack.length ? "Can be packed now" : `${num(byState.come.length)} wait for parts`, urgent: packer && toPack.length > 0 },
    { key: "ready", label: "To send", title: "Orders ready to send", count: ready.length, note: late(ready) ? `${num(late(ready))} past the due date` : "Packed and passed by QA", urgent: late(ready) > 0 },
    { key: "hold", label: "On hold", title: "On hold", count: data.held.length, note: data.held.length ? `Oldest for ${plural(data.held[0].days, "day")}` : "Nothing is on hold", urgent: data.held.length > 0 },
    { key: "stock", label: "Stock", title: "For stock", count: data.stock.reduce((a, p) => a + p.boxes, 0), note: "Boxes with no PO yet" },
    { key: "boxes", label: "Boxes", title: "All boxes", note: "Every box ever packed" },
    ...(crates ? [{ key: "crates" as const, label: "Crates", title: "Crates", note: "Returnable crates" }] : []),
  ];
  const about: Record<View, string | undefined> = {
    dispatch: "What can be loaded now, and what each open PO still waits for: PDI, packing or production.",
    pack: "Open customer POs, the earliest due first. Pack the parts; QA then samples the packed boxes at PDI.", qa: "Lots QA still has to sample at PDI. Their boxes can go on a truck once the lot passes. Lots for the orders due first are at the top.", hold: "QA stopped these lots. They don't count towards an order.",
    ready: "Every part is boxed and passed by QA.", stock: "Boxes with no PO, kept for a later order. \"Use for a PO\" shows when an open PO needs the part.", boxes: "Every box ever packed, newest first.", crates: undefined,
  };
  const heading = rail.find((r) => r.key === view)!.title;
  const printable = (sp.print ?? "").split(",").filter((c) => /^BX-[\w-]+$/.test(c)).slice(0, 200);
  const needed = new Set(orders.filter((o) => o.state !== "ready").map((o) => o.fgItemId));
  const stockPart = packer && sp.panel === "use" ? data.stock.find((p) => p.fgItemId === sp.part) : undefined;

  return (
    <RailFrame name="Finished goods" items={rail.map((r) => ({ ...r, href: `/fg?view=${r.key}` }))} open={view}>
      <CrumbTail items={[{ label: heading, tab: true }]} />
      <PageHeader title={heading} subtitle={about[view]}
        right={<span className="flex flex-wrap gap-2">
          {canView(user, "orders") && can(user, "dispatch.manage") && <Link href="/orders?kind=dispatch" className={headerBtnCls}>Dispatch<ArrowRight size={16} aria-hidden /></Link>}
          {packer && <Link href={href("/fg", { view, show: sp.show, panel: "pack" })} scroll={false} className={buttonClass({ size: "sm" })}><PackagePlus size={16} aria-hidden />Pack parts</Link>}
        </span>} />
      <Flash error={sp.error} ok={sp.ok} />
      {printable.length > 0 && <p className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line bg-surface px-4 py-3 text-sm">Stick a label on each box.<Link href={`/fg/labels?boxes=${printable.join(",")}`} target="_blank" className={headerBtnCls}><Printer size={16} aria-hidden />Print {plural(printable.length, "label")}</Link></p>}

      {view === "crates" ? <CratesTab q={q} /> : (
        <section className="space-y-3">
          <SearchBar q={q} scan={{ title: "Scan a box label" }} placeholder={view === "boxes" ? "Search by box, PO, product, customer, batch or lot" : view === "stock" ? "Search by product or customer" : "Search by PO, product or customer"} keep={{ view, show: sp.show }} clearHref={href("/fg", { view, show: sp.show })} />
          {view === "dispatch" && <Chips chips={([["all", "All open POs"], ["ready", "Ready to load"], ["pending", "Not ready yet"]] as const).map(([k, label]) => ({ href: href("/fg", { view, show: k === "all" ? undefined : k, q }), label, active: (sp.show ?? "all") === k }))} />}
          {view === "dispatch" && <DispatchBoard customers={board.map((c) => ({ ...c, pos: c.pos.filter((p) => matches(q, c.customer, p.po, ...p.lines.flatMap((l) => [l.code, l.name]))) })).filter((c) => c.pos.length > 0)} loading={loading} dispatcher={dispatcher} packer={packer} />}
          {view === "pack" && <Chips chips={(Object.keys(STATES) as State[]).map((k) => ({ href: href("/fg", { view, show: k, q }), label: STATES[k], n: byState[k].length, active: state === k }))} />}
          {view === "boxes" && <Chips chips={(Object.keys(BOX_FILTERS) as BoxFilter[]).map((k) => ({ href: href("/fg", { view, show: k, q }), label: BOX_FILTERS[k], active: filter === k }))} />}
          {view === "pack" && <Orders rows={byState[state].filter(hit)} today={today} packer={packer} here={{ view, show: sp.show, q }} empty={q ? "No order matches." : state === "now" ? "Nothing to pack right now. Orders show here when their parts reach the FG store." : "No orders here."} />}
          {view === "ready" && <Orders rows={ready.filter(hit)} today={today} packer={false} here={{ view, q }} empty={q ? "No order matches." : "No order is fully packed and passed yet."} />}
          {(view === "qa" || view === "hold") && <Lots today={today} rows={(view === "qa" ? data.waiting : data.held).filter((l) => matches(q, l.lot, l.code, l.name, l.customer, ...l.pos))} hold={view === "hold"} />}
          {view === "stock" && (
            <>
              <DataTable>
                <thead><tr><th>Product</th><th>Made for</th><th className="text-right!">Boxes</th><th className="text-right!">Parts in boxes</th><th className="text-right!">Loose</th><th>Oldest</th><th aria-label="Action" /></tr></thead>
                <tbody>
                  {data.stock.filter((p) => matches(q, p.code, p.name, p.customer)).slice(0, SHOWN).map((p) => (
                    <tr key={p.fgItemId}>
                      <td><Product code={p.code} name={p.name} /></td><td>{p.customer ?? "No customer yet"}</td><td className="text-right">{num(p.boxes)}</td><td className="text-right font-semibold">{num(p.qty)}</td><td className="text-right">{num(p.loose)}</td><td className="whitespace-nowrap" data-sort={p.oldest ?? ""}>{p.oldest ? fmtDate(p.oldest) : "Not packed"}</td>
                      <td><span className="flex flex-wrap gap-2">
                        {packer && p.boxes > 0 && needed.has(p.fgItemId) && <Link scroll={false} href={href("/fg", { view, q, panel: "use", part: p.fgItemId })} className={headerBtnCls}>Use for a PO</Link>}
                        {packer && p.loose > 0 && <Link scroll={false} href={href("/fg", { view, q, panel: "pack", part: p.fgItemId })} className={headerBtnCls}>Pack</Link>}
                      </span></td>
                    </tr>
                  ))}
                  {data.stock.length === 0 && <tr><td colSpan={7} className="text-ink-3">No boxes are kept for stock.</td></tr>}
                </tbody>
              </DataTable>
              {data.leftovers.lots > 0 && <p className="text-[13px] text-ink-2">Also {num(data.leftovers.parts)} loose parts across {lots(data.leftovers.lots)}, each too few to fill a box.</p>}
            </>
          )}
          {boxes && (
            <>
              <DataTable>
                <thead><tr><th>Box</th><th>PO</th><th>Product</th><th>Customer</th><th className="text-right!">Parts</th><th>Where</th><th>Status</th><th>Label</th></tr></thead>
                <tbody>
                  {boxes.rows.map((b) => { const s = boxState(b); return (
                    <tr key={b.id}>
                      <td className="whitespace-nowrap"><Link scroll={false} href={href("/fg", { view, show: sp.show, q, page: sp.page, box: b.boxCode })} className="font-semibold text-accent">{b.boxCode}</Link></td>
                      <td className={b.demandLine ? "font-semibold" : "text-ink-2"}>{boxPo(b)}</td><td><Product code={b.lot.item.code} name={b.lot.item.name} /></td><td>{b.customer.name}</td>
                      <td className="text-right">{num(b.qty)}</td><td className="whitespace-nowrap">{b.status === "IN_STOCK" ? b.location.code : b.dispatch?.dcNumber ?? ""}</td><td><Badge tone={s.tone}>{s.label}</Badge></td>
                      <td><Link className="font-semibold text-accent" target="_blank" href={`/fg/labels?boxes=${b.boxCode}`} aria-label={`Print the label for ${b.boxCode}`}>Print</Link></td>
                    </tr>
                  ); })}
                  {boxes.rows.length === 0 && <tr><td className="text-ink-3" colSpan={8}>{q ? "No box matches." : "No boxes here."}</td></tr>}
                </tbody>
              </DataTable>
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-2">
                <span>{boxes.total === 0 ? "" : `${num((pageNo - 1) * BOXES_PAGE + 1)} to ${num(Math.min(pageNo * BOXES_PAGE, boxes.total))} of ${plural(boxes.total, "box", "boxes")}`}</span>
                <span className="flex gap-2">
                  {pageNo > 1 && <Link className={headerBtnCls} href={href("/fg", { view, show: sp.show, q, page: String(pageNo - 1) })}>Newer</Link>}
                  {pageNo * BOXES_PAGE < boxes.total && <Link className={headerBtnCls} href={href("/fg", { view, show: sp.show, q, page: String(pageNo + 1) })}>Older</Link>}
                </span>
              </div>
            </>
          )}
        </section>
      )}

      {packer && sp.panel === "pack" && (
        <PackPanel key={`${part?.fgItemId}:${sp.order}`} part={part} first={sp.order ?? null} today={today} closeHref={here} action={pack}
          orders={orders.filter((o) => o.fgItemId === part?.fgItemId && (o.loose + o.checking + o.toCome > 0 || o.id === sp.order)).map(({ id, po, due, customer, loose, checking, toCome, open }) => ({ id, po, due, customer, loose, checking, toCome, open }))}
          choices={[
            ...orders.filter((o) => o.loose > 0).map((o) => ({ value: `order=${o.id}`, label: `${o.po}: ${o.name}`, hint: `${o.customer}, ${num(o.loose)} loose, due ${fmtDate(o.due)}` })),
            ...data.stock.filter((p) => p.loose > 0).map((p) => ({ value: `part=${p.fgItemId}`, label: `For stock: ${p.name}`, hint: `${p.code}, ${num(p.loose)} loose` })),
          ]} />
      )}
      {stockPart && <UseStockPanel part={stockPart} first={sp.order} orders={orders.filter((o) => o.fgItemId === stockPart.fgItemId && o.state !== "ready")} closeHref={here} action={giveStock} />}
      {box && <BoxPanel box={box} orders={orders.filter((o) => o.fgItemId === box.lot.itemId && o.customerId === box.customerId)} closeHref={here} action={packer ? changeBoxPo : null} />}
    </RailFrame>
  );
}

const sumQty = (lots: QaLot[]) => lots.reduce((a, l) => a + l.qty, 0);

function Product({ code, name }: { code: string; name: string }) {
  return <span className="flex min-w-0 flex-col"><span className="font-semibold">{name}</span><span className="text-xs font-normal text-ink-3">{code}</span></span>;
}

/** How much of an order is packed and passed, with QA, loose, and still to come: a bar with the same figures in words. */
function Progress({ o }: { o: FgOrder }) {
  const parts = [
    { n: o.ready, label: "ready", cls: "bg-ok" }, { n: o.waiting + o.checking, label: "waiting for PDI", cls: "bg-warn-ink" }, { n: o.stock, label: "in stock boxes", cls: "bg-primary" },
    { n: o.loose, label: "loose", cls: "bg-primary/50" }, { n: o.toCome, label: "still to come", cls: "bg-line" },
  ].filter((p) => p.n > 0);
  return (
    <span className="flex min-w-44 flex-col gap-1.5">
      <span aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full">{parts.map((p) => <span key={p.label} className={p.cls} style={{ width: `${(p.n / o.open) * 100}%` }} />)}</span>
      <span className="text-[13px] text-ink-2">{parts.map((p, i) => <span key={p.label}>{i > 0 && ", "}<b className="font-semibold text-ink">{num(p.n)}</b> {p.label}</span>)}{o.held > 0 && <span className="block text-danger-ink">{num(o.held)} more on hold, not counted above</span>}</span>
    </span>
  );
}

function Orders({ rows, today, packer, here, empty }: { rows: FgOrder[]; today: string; packer: boolean; here: Record<string, string | undefined>; empty: string }) {
  return (
    <>
      <DataTable>
        <thead><tr><th>PO</th><th>Product</th><th>Due</th><th className="text-right!">To send</th><th>Where the parts are</th>{packer && <th aria-label="Action" />}</tr></thead>
        <tbody>
          {rows.slice(0, SHOWN).map((o) => (
            <tr key={o.id}>
              <td><span className="flex flex-col"><span className="font-semibold">{o.po}</span><span className="text-xs text-ink-3">{o.customer}</span></span></td>
              <td><Product code={o.code} name={o.name} /></td>
              <td data-sort={o.due} className={cn("whitespace-nowrap", o.due < today && "font-semibold text-danger-ink")}>{fmtDate(o.due)}{o.due < today && <span className="block text-xs font-normal">Overdue</span>}</td>
              <td className="text-right font-semibold">{num(o.open)}</td>
              <td data-sort={o.ready / o.open}><Progress o={o} /></td>
              {packer && <td><span className="flex flex-wrap gap-2">
                {o.stock > 0 && <Link scroll={false} href={href("/fg", { ...here, panel: "use", part: o.fgItemId, order: o.id })} className={headerBtnCls}>Use stock boxes</Link>}
                {o.loose > 0 && <Link scroll={false} href={href("/fg", { ...here, panel: "pack", order: o.id })} className={o.state === "pack" ? buttonClass({ size: "sm" }) : headerBtnCls}>Pack</Link>}
              </span></td>}
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={packer ? 6 : 5} className="text-ink-3">{empty}</td></tr>}
        </tbody>
      </DataTable>
      {rows.length > SHOWN && <p className="text-[13px] text-ink-2">Showing the first {SHOWN} of {num(rows.length)}. Search to find another.</p>}
    </>
  );
}

function Lots({ rows, hold, today }: { rows: QaLot[]; hold: boolean; today: string }) {
  return (
    <DataTable>
      <thead><tr><th>Product</th><th>For</th><th>Order due</th><th>Lot</th><th className="text-right!">Parts</th><th className="text-right!">{hold ? "Days on hold" : "Days waiting"}</th>{hold && <th>QA&apos;s reason</th>}</tr></thead>
      <tbody>
        {rows.slice(0, SHOWN).map((l) => (
          <tr key={l.lot}>
            <td><Product code={l.code} name={l.name} /></td><td><span className="flex flex-col">{l.pos.map((po) => <span key={po} className="whitespace-nowrap font-semibold">{po}</span>)}<span className="text-xs text-ink-3">{l.customer}</span></span></td>
            <td data-sort={l.due ?? "9"} className={cn("whitespace-nowrap", l.due && l.due < today && "font-semibold text-danger-ink")}>{l.due ? fmtDate(l.due) : "No date"}{l.due && l.due < today && <span className="block text-xs font-normal">Overdue</span>}</td><td className="whitespace-nowrap">{l.lot}</td>
            <td className="text-right font-semibold" data-sort={l.qty}>{num(l.qty)}<span className="block text-xs font-normal text-ink-3">{l.boxes === 0 ? "Loose" : `${plural(l.boxes, "box", "boxes")}${l.loose > 0 ? `, ${num(l.loose)} loose` : ""}`}</span></td><td className="text-right">{num(l.days)}</td>{hold && <td>{l.note ?? "No reason recorded"}</td>}
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={7} className="text-ink-3">{hold ? "Nothing is on hold." : "Nothing is waiting for PDI."}</td></tr>}
      </tbody>
    </DataTable>
  );
}

/** Finished goods › Dispatch: per customer, its POs and parts with what can be loaded now and what each of the rest waits for. */
function DispatchBoard({ customers, loading, dispatcher, packer }: {
  customers: BoardCustomer[]; loading: { id: string; dcNumber: string; customerId: string; _count: { boxes: number } }[]; dispatcher: boolean; packer: boolean;
}) {
  if (customers.length === 0) return <p className="rounded-[10px] border border-line bg-surface px-4 py-6 text-sm text-ink-3">No open customer PO matches.</p>;
  return (
    <div className="space-y-4">
      {customers.map((c) => {
        const loads = loading.filter((d) => d.customerId === c.customerId);
        return (
          <section key={c.customerId} className="space-y-2 rounded-[14px] border border-line bg-surface p-4">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold">{c.customer}</h3>
                <p className="text-[13px] text-ink-2">
                  {c.readyParts > 0 ? <><b className="text-ok-ink">{num(c.readyParts)} parts ready to load</b> on {plural(c.readyLines, "delivery", "deliveries")}</> : "Nothing ready to load yet"}
                  {c.pendingLines > 0 && <>, {num(c.pendingLines)} not ready</>}{c.late > 0 && <span className="font-semibold text-danger-ink">, {num(c.late)} overdue</span>}
                </p>
              </div>
              <span className="flex flex-wrap items-center gap-2">
                {loads.map((d) => <Link key={d.id} href={`/dispatch/${d.id}`} className={headerBtnCls}>Loading {d.dcNumber} · {plural(d._count.boxes, "box", "boxes")}<ArrowRight size={14} aria-hidden /></Link>)}
                {dispatcher && c.readyParts > 0 && <Link href={href("/orders", { dir: "sell", view: "dispatches", new: "dispatch", customer: c.customerId })} className={buttonClass({ size: "sm" })}>Make pick list</Link>}
              </span>
            </header>
            <DataTable>
              <thead><tr><th>PO</th><th>Product</th><th>Due</th><th className="text-right!">To send</th><th className="text-right!">Ready to load</th><th>The rest</th><th>Status</th></tr></thead>
              <tbody>
                {c.pos.flatMap((p) => p.lines.map((l, i) => {
                  const st = LINE_STATE[l.state];
                  const rest = [
                    { n: l.waiting + l.checking, t: "waiting for PDI" }, { n: l.stock + l.loose, t: "to pack" }, { n: l.toCome, t: "still to make" },
                  ].filter((x) => x.n > 0);
                  return (
                    <tr key={l.id}>
                      <td data-sort={p.po}>{i === 0 ? <span className="flex flex-col"><span className="font-semibold">{p.po}</span><span className="text-xs text-ink-3">{num(p.ready)} of {num(p.open)} ready</span></span> : <span className="sr-only">{p.po}</span>}</td>
                      <td><Product code={l.code} name={l.name} /></td>
                      <td data-sort={l.due} className={cn("whitespace-nowrap", l.late && "font-semibold text-danger-ink")}>{fmtDate(l.due)}{l.late && <span className="block text-xs font-normal">Overdue</span>}</td>
                      <td className="text-right">{num(l.open)}</td>
                      <td className={cn("text-right font-semibold", l.ready > 0 ? "text-ok-ink" : "text-ink-3")}>{num(Math.min(l.ready, l.open))}</td>
                      <td className="text-[13px] text-ink-2">{rest.length ? rest.map((x, j) => <span key={x.t}>{j > 0 && ", "}<b className="font-semibold text-ink">{num(x.n)}</b> {x.t}</span>) : l.held > 0 ? "" : "—"}{l.held > 0 && <span className="block text-danger-ink">{num(l.held)} more on hold, not counted</span>}
                        {packer && l.stock + l.loose > 0 && <> · <Link scroll={false} href={href("/fg", { view: "pack", panel: "pack", order: l.id })} className="font-semibold text-accent">Pack</Link></>}
                      </td>
                      <td><Badge tone={st.tone}>{st.label}</Badge></td>
                    </tr>
                  );
                }))}
              </tbody>
            </DataTable>
          </section>
        );
      })}
    </div>
  );
}

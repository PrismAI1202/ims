import Link from "next/link";
import { ArrowRight, PackagePlus, Printer } from "lucide-react";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { href, matches } from "@/lib/url";
import { fmtDate } from "@/lib/plant-time";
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

export const instant = false;

const VIEWS = ["pack", "qa", "hold", "ready", "stock", "boxes", "crates"] as const;
type View = (typeof VIEWS)[number];
const SHOWN = 100; // of a long list; search reaches the rest
const STATES = { now: "Pack now", come: "Waiting for parts", qa: "With QA", all: "All open orders" } as const;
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
  const packer = can(user, "fg.pack"), crates = can(user, "crates.manage");
  const asked = sp.tab === "crates" ? "crates" : VIEWS.find((v) => v === sp.view);
  const view: View = asked === "crates" ? (crates ? "crates" : "pack") : asked ?? (packer ? "pack" : crates ? "crates" : "pack");
  const state: State = sp.show === "come" || sp.show === "qa" || sp.show === "all" ? sp.show : "now";
  const filter: BoxFilter = (Object.keys(BOX_FILTERS) as BoxFilter[]).find((k) => k === sp.show) ?? "all", pageNo = Math.max(1, Math.floor(Number(sp.page)) || 1);

  const data = await fgOverview(), { orders, today } = data;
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
  const tiles: { key: View; label: string; value: number; sub: string; tone: string }[] = [
    { key: "qa", label: "Waiting for QA", value: data.waiting.length, sub: data.waiting.length ? lateLots ? `lots, ${num(lateLots)} for late orders` : `lots, ${num(sumQty(data.waiting))} parts` : "Nothing to check", tone: lateLots ? "text-danger-ink" : "text-ink" },
    { key: "pack", label: "Orders to pack now", value: toPack.length, sub: `${num(byState.come.length)} more wait for parts`, tone: toPack.length ? "text-danger-ink" : "text-ok-ink" },
    { key: "ready", label: "Orders ready to send", value: ready.length, sub: late(ready) ? `${num(late(ready))} past their due date` : "Packed and passed by QA", tone: "text-ink" },
    { key: "hold", label: "On hold", value: data.held.length, sub: data.held.length ? `lots, oldest for ${data.held[0].days} days` : "Nothing is on hold", tone: data.held.length ? "text-danger-ink" : "text-ink" },
    { key: "stock", label: "For stock", value: data.stock.reduce((a, p) => a + p.boxes, 0), sub: "boxes with no PO yet", tone: "text-ink" },
  ];
  const others: { key: View; label: string }[] = [{ key: "boxes", label: "All boxes" }, ...(crates ? [{ key: "crates" as const, label: "Crates" }] : [])];
  const printable = (sp.print ?? "").split(",").filter((c) => /^BX-[\w-]+$/.test(c)).slice(0, 200);
  const needed = new Set(orders.filter((o) => o.state !== "ready").map((o) => o.fgItemId));
  const stockPart = packer && sp.panel === "use" ? data.stock.find((p) => p.fgItemId === sp.part) : undefined;

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="STORE & SHOP FLOOR" title="Finished goods" subtitle="QA passes the parts, then they are packed for each customer PO and sent"
        right={<span className="flex flex-wrap gap-2">
          {canView(user, "orders") && can(user, "dispatch.manage") && <Link href="/orders?kind=dispatch" className={headerBtnCls}>Dispatch<ArrowRight size={16} aria-hidden /></Link>}
          {packer && <Link href={href("/fg", { view, show: sp.show, panel: "pack" })} scroll={false} className={buttonClass({ size: "sm" })}><PackagePlus size={16} aria-hidden />Pack parts</Link>}
        </span>} />
      <Flash error={sp.error} ok={sp.ok} />
      {printable.length > 0 && <p className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line bg-surface px-4 py-3 text-sm">Stick a label on each box.<Link href={`/fg/labels?boxes=${printable.join(",")}`} target="_blank" className={headerBtnCls}><Printer size={16} aria-hidden />Print {plural(printable.length, "label")}</Link></p>}

      <nav aria-label="Finished goods" className="space-y-3">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {tiles.map((t) => (
            <li key={t.key} className="last:col-span-2 md:last:col-span-1">
              <Link href={`/fg?view=${t.key}`} scroll={false} aria-current={view === t.key ? "page" : undefined} className={cn("flex h-full min-h-24 flex-col justify-between gap-1 rounded-[10px] border bg-surface px-4 py-3 hover:border-primary", view === t.key ? "border-primary bg-primary-soft" : "border-line")}>
                <span className="text-[13px] font-semibold text-ink-2">{t.label}</span>
                <span><b className={cn("block font-display text-[26px] font-extrabold leading-none", t.tone)}>{num(t.value)}</b><span className="mt-1 block text-xs text-ink-2">{t.sub}</span></span>
              </Link>
            </li>
          ))}
        </ul>
        <Chips chips={others.map((o) => ({ href: `/fg?view=${o.key}`, label: o.label, active: view === o.key }))} />
      </nav>

      {view === "crates" ? <CratesTab q={q} /> : (
        <section className="space-y-3">
          <div>
            <h2 className="font-display text-lg font-bold">{{ pack: "Orders to pack", qa: "Waiting for QA", hold: "On hold", ready: "Orders ready to send", stock: "For stock", boxes: "All boxes" }[view]}</h2>
            <p className="text-sm text-ink-2">{{
              pack: "Open customer POs, the earliest due first. Only parts QA has passed can be packed.", qa: "Parts can be packed once QA passes their lot. Lots for the orders due first are at the top.", hold: "QA stopped these lots. They don't count towards an order.",
              ready: "Every part is boxed and passed by QA.", stock: "Boxes with no PO, kept for a later order. \"Use for a PO\" shows when an open PO needs the part.", boxes: "Every box ever packed, newest first.",
            }[view]}</p>
          </div>
          <SearchBar q={q} scan={{ title: "Scan a box label" }} placeholder={view === "boxes" ? "Search by box, PO, product, customer, batch or lot" : view === "stock" ? "Search by product or customer" : "Search by PO, product or customer"} keep={{ view, show: sp.show }} clearHref={href("/fg", { view, show: sp.show })} />
          {view === "pack" && <Chips chips={(Object.keys(STATES) as State[]).map((k) => ({ href: href("/fg", { view, show: k, q }), label: STATES[k], n: byState[k].length, active: state === k }))} />}
          {view === "boxes" && <Chips chips={(Object.keys(BOX_FILTERS) as BoxFilter[]).map((k) => ({ href: href("/fg", { view, show: k, q }), label: BOX_FILTERS[k], active: filter === k }))} />}
          {view === "pack" && <Orders rows={byState[state].filter(hit)} today={today} packer={packer} here={{ view, show: sp.show, q }} empty={q ? "No order matches." : state === "now" ? "Nothing to pack right now. Orders show here when QA passes their parts." : "No orders here."} />}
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
    </div>
  );
}

const sumQty = (lots: QaLot[]) => lots.reduce((a, l) => a + l.qty, 0);

function Product({ code, name }: { code: string; name: string }) {
  return <span className="flex min-w-0 flex-col"><span className="font-semibold">{name}</span><span className="text-xs font-normal text-ink-3">{code}</span></span>;
}

/** How much of an order is packed and passed, with QA, loose, and still to come: a bar with the same figures in words. */
function Progress({ o }: { o: FgOrder }) {
  const parts = [
    { n: o.ready, label: "ready", cls: "bg-ok" }, { n: o.waiting + o.checking, label: "with QA", cls: "bg-warn-ink" }, { n: o.stock, label: "in stock boxes", cls: "bg-primary" },
    { n: o.loose, label: "loose", cls: "bg-primary/50" }, { n: o.toCome, label: "still to come", cls: "bg-line" },
  ].filter((p) => p.n > 0);
  return (
    <span className="flex min-w-44 flex-col gap-1.5">
      <span aria-hidden className="flex h-2 gap-0.5 overflow-hidden rounded-full">{parts.map((p) => <span key={p.label} className={p.cls} style={{ width: `${(p.n / o.open) * 100}%` }} />)}</span>
      <span className="text-[13px] text-ink-2">{parts.map((p, i) => <span key={p.label}>{i > 0 && ", "}<b className="font-semibold text-ink">{num(p.n)}</b> {p.label}</span>)}{o.held > 0 && <span className="text-danger-ink">, {num(o.held)} on hold</span>}</span>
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
        {rows.length === 0 && <tr><td colSpan={7} className="text-ink-3">{hold ? "Nothing is on hold." : "Nothing is waiting for QA."}</td></tr>}
      </tbody>
    </DataTable>
  );
}

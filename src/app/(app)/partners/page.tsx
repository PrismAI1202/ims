import { CountPill } from "@/components/ui/count-pill";
import { statusWord } from "@/lib/status-words";
import { CrumbTail } from "@/components/breadcrumbs";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { db } from "@/server/db";
import { requireView } from "@/server/auth/guard";
import { can, seesCosts } from "@/server/auth/permissions";
import { customerPage, customerRows, partnersToComplete, supplierPage, supplierRows } from "@/server/services/partners";
import { poTracker, summaryOf, TRACKER_FILTERS, type TrackerFilter } from "@/server/services/po-tracker";
import { ENOUGH_DELIVERIES, periodDays, type OnTime, type Usual } from "@/lib/partner-stats";
import { itemType } from "@/lib/item-types";
import { matches } from "@/lib/url";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { CatalogueRows } from "@/components/catalogue-rows";
import { PartnerTimeline, type TimelineOrder } from "@/components/partner-timeline";
import { PoTrackerList } from "@/components/po-tracker";
import { RailFrame } from "@/components/rail-frame";
import { SearchBar } from "@/components/search-bar";
import { SidePanel } from "@/components/side-panel";
import { Badge, Card, Chips, Mono, PageHeader, ScrollArea, SectionTitle, type Tone, SegmentedTabs } from "@/components/ui";
import { Combobox } from "@/components/ui/combobox";
import { StatTile } from "@/components/ui/data";
import { day, num, plural, shortRupees } from "@/components/partners/format";
import { ContactCard, PartnerForm, PeriodFilter } from "@/components/partners/parts";
import { PricePanel } from "@/components/partners/price-panel";
import { CustomerPartsTable, CustomerTable, SupplierItemsTable, SupplierTable } from "@/components/partners/tables";
import { saveSupplierCatalogue } from "../masters/actions";
import { askPrice } from "./actions";

export const instant = false;

type Search = { tab?: string; id?: string; q?: string; days?: string; show?: string; item?: string; panel?: string; v?: string; state?: string; page?: string; error?: string; ok?: string };
type User = Awaited<ReturnType<typeof requireView>>;

const usualText = (u: Usual) => (u.days === null ? "No deliveries in the last year" : u.deliveries < ENOUGH_DELIVERIES ? `${u.days} days, from only ${plural(u.deliveries, "delivery", "deliveries")}` : `${u.days} days`);
const onTimeTile = (v: OnTime, days: number) => ({
  label: "On time", value: v.pct === null ? "—" : `${v.pct}%`, note: v.pct === null ? `Nothing was due in ${days} days` : `${v.onTime} of ${v.due} lines due`,
  noteTone: v.pct === null ? "neutral" as const : v.pct >= 80 ? "ok" as const : v.pct >= 50 ? "warn" as const : "danger" as const,
});

export default async function PartnersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("partners");
  const sp = await searchParams;
  const seesCustomers = can(user, "customers.view");
  const sup = !seesCustomers || sp.tab !== "customers";
  if (!seesCustomers && sp.tab === "customers") redirect("/partners?tab=suppliers");
  const days = periodDays(sp.days);
  if (sp.id) return sup ? <Supplier user={user} id={sp.id} days={days} sp={sp} /> : <Customer user={user} id={sp.id} days={days} sp={sp} />;

  const q = sp.q?.trim() || undefined, tab = sup ? "suppliers" : "customers", kind = sup ? "supplier" : "customer";
  const at = (over: Record<string, string | undefined>) => `/partners?${new URLSearchParams(Object.entries({ tab, q, days: String(days), show: sp.show, ...over }).filter((e): e is [string, string] => !!e[1]))}`;
  const waiting = (["price.approve", "price.buy", "price.sell"] as const).some((p) => can(user, p))
    ? await db.priceChange.count({ where: { status: "PENDING", side: { in: [...(seesCosts(user) ? ["BUY" as const] : []), ...(seesCustomers ? ["SELL" as const] : [])] } } }) : null;

  // Only who edits the list is told what is missing on it.
  const edits = can(user, "partners.manage"), gaps = edits ? await partnersToComplete() : { suppliers: 0, customers: 0 };
  const known = <T extends { missing: string[] }>(rows: T[]) => (edits ? rows : rows.map((r) => ({ ...r, missing: [] })));
  const all = sup ? known(await supplierRows(days)) : known(await customerRows(days));
  const [nSup, nCus] = seesCustomers ? await Promise.all([db.supplier.count({ where: { active: true } }), db.customer.count({ where: { active: true } })]) : [0, 0];
  const filters: [string, string, (r: (typeof all)[number]) => boolean][] = sup
    ? [["late", "Overdue POs", (r) => "latePos" in r && r.latePos > 0], ["open", "Open POs", (r) => "openPos" in r && r.openPos > 0], ["never", "Never ordered", (r) => !r.everOrdered], ["inactive", "Inactive", (r) => !r.active]]
    : [["overdue", "Overdue", (r) => "overdueQty" in r && r.overdueQty > 0], ["open", "Still to ship", (r) => "toShip" in r && r.toShip > 0], ["never", "No orders", (r) => !r.everOrdered], ["inactive", "Inactive", (r) => !r.active]];
  if (sup ? gaps.suppliers : gaps.customers) filters.unshift(["missing", "Details missing", (r) => r.missing.length > 0]);
  const pick = filters.find(([k]) => k === sp.show)?.[2];
  const shown = all.filter((r) => (!pick || pick(r)) && matches(q, r.name, r.code, r.phone ?? "", r.contactName ?? "", ..."items" in r ? r.items : []));
  const gap = (n: number) => (n > 0 ? { note: "Details missing", urgent: true, badge: n } : {});
  const query = new URLSearchParams({ tab, days: String(days) }).toString();

  return (
    <RailFrame name="Customers & suppliers" open={tab} items={seesCustomers ? [
      { key: "suppliers", label: "Suppliers", title: "Suppliers", href: `/partners?tab=suppliers&days=${days}`, count: nSup, note: "Who we buy from", ...gap(gaps.suppliers) },
      { key: "customers", label: "Customers", title: "Customers", href: `/partners?tab=customers&days=${days}`, count: nCus, note: "Who we sell to", ...gap(gaps.customers) },
    ] : []}>
      <PageHeader title={sup ? "Suppliers" : "Customers"} right={
        <>
          {waiting !== null && <Link href="/partners/prices" className={btnSecondaryCls}>Price changes{can(user, "price.approve") ? <CountPill n={waiting} className="ml-1.5" /> : waiting > 0 && <span className="ml-1.5 text-xs text-ink-3">{waiting} waiting</span>}</Link>}
          {can(user, "partners.manage") && <Link href={at({ panel: "new" })} scroll={false} className={btnCls}><Plus size={18} aria-hidden /> Add {kind}</Link>}
        </>} />
      <Flash error={sp.error} ok={sp.ok} />
      <SearchBar q={q} placeholder={sup ? "Search by supplier, item code, person or phone" : "Search by customer, person or phone"} keep={{ tab, days: String(days), show: sp.show }} clearHref={at({ q: undefined })} />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <Chips chips={[{ href: at({ show: undefined }), label: "All", n: all.length, active: !pick }, ...filters.map(([k, label, f]) => ({ href: at({ show: k }), label, n: all.filter(f).length, active: sp.show === k }))]} />
        <PeriodFilter days={days} params={{ tab, q, show: sp.show }} />
      </div>
      {sup ? <SupplierTable rows={seesCosts(user) ? shown as Awaited<ReturnType<typeof supplierRows>> : (shown as Awaited<ReturnType<typeof supplierRows>>).map((r) => ({ ...r, orderedValue: 0 }))} days={days} query={query} costs={seesCosts(user)} /> : <CustomerTable rows={shown as Awaited<ReturnType<typeof customerRows>>} days={days} query={query} />}
      <p className="text-xs text-ink-3">{sup
        ? "Usually takes: the middle value of the last 12 months, from the day the PO was sent or approved until the item had fully arrived. On time: of the lines due in the period, how many had fully arrived by their date."
        : "On time: of the order lines due in the period, how many had fully shipped by their date. Forecasts are not counted as orders."}</p>
      {sp.panel === "new" && can(user, "partners.manage") && <SidePanel narrow title={`Add a ${kind}`} closeHref={at({})}><PartnerForm kind={kind} back={at({})} /></SidePanel>}
    </RailFrame>
  );
}

const PO_TONE: Record<string, Tone> = { CLOSED: "ok", CANCELLED: "neutral", REJECTED: "danger", PARTIAL: "warn", PENDING_APPROVAL: "warn" };

function OrderCard({ href, id, what, meta, status, tone }: { href: string; id: string; what: string; meta: string; status: string; tone: Tone }) {
  return (
    <Link href={href} className="flex items-center gap-3 rounded-[10px] border border-line bg-surface px-3.5 py-3 hover:border-border-strong">
      <span className="flex min-w-0 flex-1 flex-col"><Mono className="text-[13px] font-semibold">{id}</Mono><span className="truncate text-sm">{what}</span><span className="text-xs text-ink-3">{meta}</span></span>
      <Badge tone={tone}>{status}</Badge>
    </Link>
  );
}

async function Supplier({ user, id, days, sp }: { user: User; id: string; days: number; sp: Search }) {
  const p = await supplierPage(id, days);
  if (!p) notFound();
  const costs = seesCosts(user);
  const s = p.supplier, here = `/partners?tab=suppliers&id=${id}&days=${days}`, canEdit = can(user, "partners.manage"), canList = can(user, "masters.manage");
  const late = p.coming.filter((c) => c.daysLate > 0).length, slower = p.usual.days !== null && p.usual.deliveries >= ENOUGH_DELIVERIES ? p.usual.days - s.leadTimeDays : null;
  const options = (sp.panel === "items" || (sp.panel === "ask" && !can(user, "price.buy"))) && canList ? await db.item.findMany({ where: { active: true, category: { notIn: ["FG", "REGRIND"] } }, orderBy: { code: "asc" } }) : null;
  const canAsk = can(user, "price.buy") && s.active;
  const unlisted = sp.panel === "ask" && canAsk ? await db.item.findMany({ where: { active: true, category: { notIn: ["FG", "REGRIND"] }, prices: { none: { supplierId: id } } }, orderBy: { code: "asc" } }) : null;
  const timeline = sp.v === "timeline";
  const orders: TimelineOrder[] = p.orders.map((o) => ({ key: o.id, id: o.poNumber, href: `/purchase/${o.id}`, date: o.raised, until: o.due ?? undefined, what: o.what, meta: `${o.meta}, ${day(o.raised)}`, status: statusWord(o.status), open: o.status === "APPROVED" || o.status === "PARTIAL" }));

  return (
    <div className="space-y-5">
      <CrumbTail items={[{ label: "Suppliers", href: `/partners?tab=suppliers&days=${days}` }, { label: s.name }]} />
      <PageHeader eyebrow={s.code} title={s.name} subtitle={s.active ? undefined : "Inactive supplier"}
        right={canEdit && <Link href={`${here}&panel=edit`} scroll={false} className={btnSecondaryCls}>Edit details</Link>}>
      </PageHeader>
      <Flash error={sp.error} ok={sp.ok} />
      <ContactCard c={s} editHref={canEdit ? `${here}&panel=edit` : undefined} extra={[
        ["Agreed delivery", `${s.leadTimeDays} days`],
        ["Usually takes", <span key="u" className={slower && slower > 0 ? "font-semibold text-danger-ink" : ""}>{usualText(p.usual)}{slower && slower > 0 ? `, ${slower} longer than agreed` : ""}</span>],
      ]} />

      <section className="space-y-3">
        <PeriodFilter days={days} params={{ tab: "suppliers", id, v: sp.v }} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Ordered" value={costs ? shortRupees(p.ordered.value) : plural(p.ordered.pos, "PO")} note={costs ? plural(p.ordered.pos, "PO") : `in ${days} days`} />
          <StatTile label="Received" value={costs ? shortRupees(p.received.value) : plural(p.received.deliveries, "delivery", "deliveries")} note={costs ? plural(p.received.deliveries, "delivery", "deliveries") : `in ${days} days`} />
          <StatTile {...onTimeTile(p.onTime, days)} />
          <StatTile label="Rejected by QC" value={plural(p.rejected.lots, "lot")} noteTone={p.rejected.lots ? "danger" : "neutral"}
            note={p.rejected.returns ? `${plural(p.rejected.returns, "return")}${costs ? `, ${shortRupees(p.rejected.returnValue)}` : ""}` : p.rejected.of ? `of ${num(p.rejected.of)} inspected` : "Nothing inspected"} />
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><SectionTitle>What they supply</SectionTitle>{costs && <p className="text-sm text-ink-3">Open an item for its price history{can(user, "price.buy") ? ", or to ask for a new price" : ""}.</p>}</div>
          {canList && <Link href={`${here}&panel=items`} scroll={false} className={btnSecondaryCls}>Add or remove items</Link>}
          {!canList && canAsk && <Link href={`${here}&panel=ask`} scroll={false} className={btnSecondaryCls}>Ask to add an item</Link>}
        </div>
        <SupplierItemsTable rows={costs ? p.items : p.items.map((i) => ({ ...i, price: 0, waiting: null }))} costs={costs} days={days} agreed={s.leadTimeDays} href={here} />
      </section>

      <section className="space-y-2">
        <SectionTitle>Still to come {p.coming.length > 0 && <span className="text-sm font-normal text-ink-3">{plural(p.coming.length, "PO")}{late > 0 && <b className="text-danger-ink">, {late} overdue</b>}</span>}</SectionTitle>
        {p.coming.length === 0 ? <p className="text-sm text-ink-3">Nothing on order.</p> : (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {p.coming.map((c) => <OrderCard key={c.poId} href={`/purchase/${c.poId}`} id={c.poNumber} what={c.lines.map((l) => `${num(l.toCome)} ${l.uom} ${l.code}`).join(", ")}
              meta={c.due ? `${c.daysLate ? "Was due" : "Due"} ${day(c.due)}` : "No date given"} status={c.daysLate ? `${plural(c.daysLate, "day")} overdue` : "On order"} tone={c.daysLate ? "danger" : "info"} />)}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle>All orders <span className="text-sm font-normal text-ink-3">{num(p.orders.length)}</span></SectionTitle>
          {p.orders.length > 0 && <div className="w-full sm:w-64"><SegmentedTabs tabs={[{ href: here, label: "List", active: !timeline }, { href: `${here}&v=timeline`, label: "Timeline", active: timeline }]} /></div>}
        </div>
        {p.orders.length === 0 ? <p className="text-sm text-ink-3">No orders yet.</p>
          : timeline ? <PartnerTimeline orders={[...orders].sort((x, y) => x.date.localeCompare(y.date))} today={new Date().toISOString()} />
          : <ScrollArea size="md" label="All orders"><div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">{p.orders.map((o) => <OrderCard key={o.id} href={`/purchase/${o.id}`} id={o.poNumber} what={o.what} meta={`${o.meta}, ${day(o.raised)}`} status={statusWord(o.status)} tone={PO_TONE[o.status] ?? "info"} />)}</div></ScrollArea>}
      </section>

      {sp.panel === "edit" && canEdit && <SidePanel narrow title={`Edit ${s.name}`} closeHref={here}><PartnerForm kind="supplier" v={s} back={here} /></SidePanel>}
      {options && (
        <SidePanel title="Items they supply" subtitle={s.name} closeHref={here}>
          <p className="text-sm text-ink-3">Add an item with its first price, or take one off the list. A price already on file changes from the item itself, with a reason and the admin&apos;s approval.</p>
          <Form action={saveSupplierCatalogue} className="space-y-3">
            <input type="hidden" name="supplierId" value={id} /><input type="hidden" name="back" value={here} />
            <CatalogueRows compact kind="item" options={options.map((i) => ({ id: i.id, label: `${i.code} · ${i.name}`, hint: `${itemType(i.category).name}, priced per ${i.uom}`, category: i.category, unit: i.uom }))}
              initial={p.items.map((i) => ({ id: i.itemId, price: String(i.price) }))} emptyNote="No items listed yet. Add the ones this supplier provides." />
            <button className={btnCls}>Save items</button>
          </Form>
        </SidePanel>
      )}
      {unlisted && (
        <SidePanel narrow title="Ask to add an item" subtitle={s.name} closeHref={here}>
          <Form action={askPrice} className="space-y-3">
            <input type="hidden" name="side" value="BUY" /><input type="hidden" name="supplierId" value={id} /><input type="hidden" name="back" value={here} />
            <p className="text-sm text-ink-3">Once the admin approves the price, the item is on this supplier&apos;s list and can go on a PO.</p>
            <Combobox name="itemId" label="Item" required placeholder="Search code or name" searchPlaceholder="Type a code or part of the name" emptyText="Nothing matches." options={unlisted.map((i) => ({ value: i.id, label: `${i.code} · ${i.name}`, hint: `per ${i.uom}` }))} />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Their price (₹)<input name="price" type="number" inputMode="decimal" step="any" min="0.0001" required className={inputCls} /></label>
              <label className="text-sm">Starts on<input name="effectiveFrom" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} className={inputCls} /></label>
            </div>
            <label className="block text-sm">Reason<textarea name="reason" required minLength={5} maxLength={500} rows={2} placeholder="Why we want to buy it from them" className={inputCls} /></label>
            <label className="block text-sm">Quotation (optional, PDF or photo)<input name="attachment" type="file" accept=".pdf,.png,.jpg,.jpeg" className={`${inputCls} py-2`} /></label>
            <button className={btnCls}>Send to admin</button>
          </Form>
        </SidePanel>
      )}
      {costs && sp.item && <PricePanel side="BUY" partner={s} itemId={sp.item} userId={user.id} canAsk={can(user, "price.buy")} canDecide={can(user, "price.approve")} closeHref={here} here={`${here}&item=${sp.item}`} />}
    </div>
  );
}

async function Customer({ user, id, days, sp }: { user: User; id: string; days: number; sp: Search }) {
  const p = await customerPage(id, days);
  if (!p) notFound();
  const c = p.customer, here = `/partners?tab=customers&id=${id}&days=${days}`, canEdit = can(user, "partners.manage");
  const view = sp.v === "dispatches" || sp.v === "timeline" ? sp.v : "pos";
  const state = (TRACKER_FILTERS.find(([f]) => f === sp.state)?.[0] ?? "open") as TrackerFilter;
  const pos = view === "pos" ? await poTracker({ customerId: id, filter: state }) : null;
  const crates = p.crates.reduce((a, x) => a + x.qty, 0);
  const due = view === "timeline" ? await db.demandLine.findMany({ where: { customerId: id, type: { in: ["FIRM", "SPOT"] } }, orderBy: { dueDate: "asc" }, include: { fgItem: { select: { code: true, name: true } } } }) : [];
  const timeline: TimelineOrder[] = [
    ...due.map((d) => ({ key: d.id, id: d.fgItem.code, what: d.fgItem.name, date: d.dueDate.toISOString(), meta: `${num(d.qty)} pcs, due ${day(d.dueDate.toISOString())}`, status: d.shippedQty >= d.qty ? "Shipped" : "To ship", open: d.shippedQty < d.qty })),
    ...(view === "timeline" ? p.dispatches : []).map((d) => ({ key: d.id, id: d.dcNumber, href: `/dispatch/${d.id}`, what: d.what, date: d.at, meta: `${num(d.qty)} pcs, ${day(d.at)}`, status: statusWord(d.status), open: d.status === "LOADING" })),
  ].sort((x, y) => x.date.localeCompare(y.date));

  return (
    <div className="space-y-5">
      <CrumbTail items={[{ label: "Customers", href: `/partners?tab=customers&days=${days}` }, { label: c.name }]} />
      <PageHeader eyebrow={c.code} title={c.name} subtitle={c.active ? undefined : "Inactive customer"}
        right={canEdit && <Link href={`${here}&panel=edit`} scroll={false} className={btnSecondaryCls}>Edit details</Link>}>
      </PageHeader>
      <Flash error={sp.error} ok={sp.ok} />
      <ContactCard c={c} editHref={canEdit ? `${here}&panel=edit` : undefined} extra={[["Segment", c.segment === "AUTOMOTIVE" ? "Automotive" : "Non-automotive"], ["Box label", c.labelFormat === "OEM" ? "OEM QR label" : "Our own label"], ["QA check before loading", c.pdirRequired ? "Yes, every load" : "No"]]} />

      <section className="space-y-3">
        <PeriodFilter days={days} params={{ tab: "customers", id, v: sp.v, state: sp.state }} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatTile label="Still to ship" value={num(p.toShip)} unit="pcs" note={p.nextDue ? `Next due ${day(p.nextDue)}` : "Nothing due ahead"} />
          <StatTile label="Overdue" value={num(p.overdueQty)} unit="pcs" noteTone={p.overdueLines ? "danger" : "ok"} note={p.overdueLines ? plural(p.overdueLines, "order line") : "Nothing overdue"} />
          <StatTile label="Shipped" value={num(p.shippedQty)} unit="pcs" note={`${shortRupees(p.shippedValue)}, ${plural(p.trips, "dispatch", "dispatches")}`} />
          <StatTile {...onTimeTile(p.onTime, days)} />
          <StatTile label="Crates they hold" value={num(crates)} note={p.crates.length ? p.crates.slice(0, 2).map((x) => `${num(x.qty)} ${x.code}`).join(", ") : "None out"} />
        </div>
      </section>

      <section className="space-y-2">
        <div><SectionTitle>Parts they buy</SectionTitle><p className="text-sm text-ink-3">Open a part for its price history{can(user, "price.sell") ? ", or to ask for a new price" : ""}.</p></div>
        <CustomerPartsTable rows={p.parts} days={days} href={here} />
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle>Orders and dispatches</SectionTitle>
          <div className="w-full sm:w-96"><SegmentedTabs tabs={([["pos", "POs"], ["dispatches", "Dispatches"], ["timeline", "Timeline"]] as const).map(([v, label]) => ({ href: v === "pos" ? here : `${here}&v=${v}`, label, active: view === v }))} /></div>
        </div>
        {pos && (
          <>
            <Chips chips={TRACKER_FILTERS.map(([f, label]) => ({ href: f === "open" ? here : `${here}&state=${f}`, label, n: pos.counts[f], active: f === state }))} />
            <PoTrackerList key={state} rows={pos.rows.map(summaryOf)} today={new Date().toISOString().slice(0, 10)} />
          </>
        )}
        {view === "dispatches" && (p.dispatches.length === 0 ? <p className="text-sm text-ink-3">No dispatches yet.</p> : (
          <ScrollArea label="Dispatches"><div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">{p.dispatches.map((d) => <OrderCard key={d.id} href={`/dispatch/${d.id}`} id={d.dcNumber} what={d.what} meta={`${num(d.qty)} pcs, ${day(d.at)}`} status={statusWord(d.status)} tone={d.status === "LOADING" ? "info" : d.status === "DISPATCHED" ? "ok" : "neutral"} />)}</div></ScrollArea>
        ))}
        {view === "timeline" && (timeline.length ? <ScrollArea label="Timeline"><PartnerTimeline orders={timeline} today={new Date().toISOString()} /></ScrollArea> : <Card><p className="text-sm text-ink-3">No orders yet.</p></Card>)}
      </section>

      {sp.panel === "edit" && canEdit && <SidePanel narrow title={`Edit ${c.name}`} closeHref={here}><PartnerForm kind="customer" v={c} back={here} /></SidePanel>}
      {sp.item && <PricePanel side="SELL" partner={c} itemId={sp.item} userId={user.id} canAsk={can(user, "price.sell")} canDecide={can(user, "price.approve")} closeHref={here} here={`${here}&item=${sp.item}`} />}
    </div>
  );
}

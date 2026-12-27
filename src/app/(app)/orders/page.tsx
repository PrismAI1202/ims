import { statusWord } from "@/lib/status-words";
import { redirect } from "next/navigation";
import { ScanSearch } from "@/components/scan-search";
import { Form } from "@/components/form";
import Link from "next/link";
import { workOfOrders } from "@/server/services/work-counts";
import { ChevronLeft, ChevronRight, Plus, Search, SlidersHorizontal, Upload, Zap } from "lucide-react";
import { db } from "@/server/db";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { createDispatch } from "@/server/services/dispatch";
import { DomainError } from "@/server/services/inventory";
import { importPurchaseOrders, parsePoRows } from "@/server/services/po-import";
import { importDemand } from "@/server/services/demand";
import { MAX_UPLOAD_BYTES, parseDemandRows, readSpreadsheet } from "@/server/services/demand-import";
import { readLines } from "@/server/line-form";
import {
  filterOrders, listOrders, orderParties, paginate,
  type OrderFilters, type OrderRow, type OrderStateFilter,
} from "@/server/services/orders";
import { poTracker, summaryOf, TRACKER_FILTERS, type TrackerFilter } from "@/server/services/po-tracker";
import { draftPos } from "@/server/services/customer-po";
import { CustomerPoDrafts } from "@/components/customer-po-drafts";
import { PoTrackerList } from "@/components/po-tracker";
import { SortLink } from "@/components/sort-link";
import { parseSort, sortParam, sortRows, type SortBy } from "@/lib/sort";
import { btnCls, btnSecondaryCls, Flash, inputCls } from "@/components/flash";
import { RailFrame } from "@/components/rail-frame";
import type { RailItem } from "@/components/side-rail";
import { CountPill } from "@/components/ui/count-pill";
import { SidePanel } from "@/components/side-panel";
import { href } from "@/lib/url";
import { DownloadLink } from "@/components/download-link";
import { NewPickListForm, type LineOption } from "@/components/order-lines";
import { pickSuggestions } from "@/lib/pick-suggest";
import { Badge, Card, Mono, PageHeader, ProgressBar } from "@/components/ui";

export const instant = false;

async function createPickList(formData: FormData) {
  "use server";
  const user = await requirePermission("dispatch.manage");
  let id = "", no = "", check = false;
  return runAction(() => `/dispatch/${id}`, () => `Pick list ${no} created. ${check ? "Send it to QA before loading." : "Scan the boxes to load."}`, async () => {
    const d = await createDispatch({
      customerId: String(formData.get("customerId")),
      lines: readLines(formData).map((l) => ({ itemId: l.itemId, qty: l.qty })), userId: user.id,
    });
    id = d.id; no = d.dcNumber; check = d.pdirRequired;
  }, "/orders?dir=sell&view=dispatches&new=dispatch");
}

// Importing: orders that are raised in another tool, or tracked by hand, come in from a file. A file with any bad row is
// rejected as a whole, so nothing half-loads.
async function readUpload(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new DomainError("Choose a .csv or .xlsx file first.", ["file"]);
  if (file.size > MAX_UPLOAD_BYTES) throw new DomainError("File is larger than 5 MB.");
  try {
    return { name: file.name, rows: await readSpreadsheet(Buffer.from(await file.arrayBuffer()), file.name) };
  } catch (e) {
    throw new DomainError(e instanceof Error ? e.message : "Could not read the file.");
  }
}

async function importPoFile(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage");
  let msg = "";
  return runAction("/orders?dir=buy", () => msg, async () => {
    const { rows } = await readUpload(formData);
    const parsed = parsePoRows(rows);
    const r = await importPurchaseOrders({ groups: parsed.groups, rowErrors: parsed.errors, userId: user.id });
    const lines = r.created.reduce((a, c) => a + c.lines, 0);
    msg = `Imported ${r.created.length} purchase order${r.created.length === 1 ? "" : "s"} (${lines} line${lines === 1 ? "" : "s"}).`
      + (r.skipped.length ? ` Skipped ${r.skipped.length} already loaded: ${r.skipped.slice(0, 5).join(", ")}${r.skipped.length > 5 ? "…" : ""}.` : "");
  }, "/orders?dir=buy&new=import");
}

async function importCustomerFile(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  let msg = "";
  return runAction("/orders?dir=sell", () => msg, async () => {
    const { name, rows } = await readUpload(formData);
    const parsed = parseDemandRows(rows);
    const r = await importDemand({ fileName: name, rows: parsed.ok, rowErrors: parsed.errors, replaceForecast: formData.get("replaceForecast") === "on", userId: user.id });
    msg = `Imported ${r.imported} customer order line${r.imported === 1 ? "" : "s"}${r.replaced ? `, replacing ${r.replaced} older forecast line${r.replaced === 1 ? "" : "s"}` : ""}.`;
  }, "/orders?dir=sell&new=import");
}

type Search = {
  dir?: string; view?: string; kind?: string; state?: string; party?: string; seg?: string; from?: string; to?: string; q?: string; sort?: string; by?: string; page?: string;
  po?: string; new?: string; item?: string; qty?: string; error?: string; ok?: string; customer?: string;
};

const STATES: OrderStateFilter[] = ["active", "overdue", "closed"];
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const short = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
const ratio = (o: OrderRow) => o.lines.reduce((a, l) => a + (l.done ?? 0), 0) / Math.max(o.lines.reduce((a, l) => a + l.total, 0), 1);
const STATE_RANK = { overdue: 0, open: 1, closed: 2 } as const;
const orderSort: SortBy<OrderRow> = {
  number: { of: (o) => o.number, first: "asc" }, party: { of: (o) => o.party, first: "asc" }, done: { of: ratio, first: "asc" }, qty: { of: (o) => o.lines.reduce((a, l) => a + l.total, 0), first: "desc" },
  expected: { of: (o) => (o.state !== "closed" && o.nextExpected ? o.nextExpected.getTime() : null), first: "asc" }, status: { of: (o) => `${STATE_RANK[o.state]}${o.status}${o.stage ?? ""}`, first: "asc" }, date: { of: (o) => o.date.getTime(), first: "asc" },
};
const iso = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);

const poCols = "md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_6.5rem_minmax(9rem,auto)]";

const dcCols = "md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(7rem,auto)]";

/** A supplier PO: number, supplier, what is coming and how much has arrived, when the rest is due, and where it stands. */
function PoRowView({ o, today }: { o: OrderRow; today: Date }) {
  const done = o.lines.reduce((a, l) => a + (l.done ?? 0), 0);
  const total = o.lines.reduce((a, l) => a + l.total, 0);
  const first = o.lines[0];
  const late = o.nextExpected && o.nextExpected < today && o.state !== "closed" && o.status !== "WAITING FOR APPROVAL";
  return (
    <Link href={o.href ?? "#"} className={`grid items-center gap-x-4 gap-y-1.5 rounded-[14px] bg-white p-3 hover:bg-canvas ${poCols}`}>
      <span className="flex min-w-0 flex-col gap-0.5">
        <Mono className="truncate text-[14px] font-semibold">{o.number}</Mono>
        <span className="truncate text-xs text-ink-3">{day(o.date)}{o.segment === "AUTOMOTIVE" ? " · Automotive" : ""}{o.ref && <> · Ref <Mono>{o.ref}</Mono></>}</span>
      </span>
      <span className="truncate text-[13px] font-semibold">{o.party}</span>
      <span className="flex min-w-0 flex-col gap-1">
        {first && (
          <span className="flex items-baseline justify-between gap-2 text-[13px]">
            <span className="min-w-0 truncate"><strong>{first.label}</strong>{o.lines.length > 1 && <span className="text-ink-3"> +{o.lines.length - 1} more</span>}</span>
            <Mono className="flex-none text-xs">{done.toLocaleString()} / {total.toLocaleString()} {first.uom}</Mono>
          </span>
        )}
        <ProgressBar value={done} max={Math.max(total, 1)} color={done >= total ? "#1E7A46" : "#1D4ED8"} />
      </span>
      <span className={`text-[13px] ${late ? "font-semibold text-danger" : "text-ink-2"}`}>
        <span className="text-xs text-ink-3 md:hidden">Expected </span>{o.nextExpected && o.state !== "closed" ? short(o.nextExpected) : "—"}
      </span>
      <span className="flex flex-wrap items-center gap-1.5 md:justify-end">
        {o.amendedUnseen && <Badge tone="warn">Amended</Badge>}
        {o.expedite && <span title="The supplier has been asked to expedite" className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-bold uppercase text-warn-ink"><Zap size={11} aria-hidden /> Expedite</span>}
        {o.stage && <Badge tone={o.stage.startsWith("Accepted") ? "ok" : "neutral"}>{o.stage}</Badge>}
        {o.state === "closed" || o.status === "PARTIAL" || o.status === "WAITING FOR APPROVAL" || late ? <Badge tone={o.tone}>{late ? "Late" : statusWord(o.status)}</Badge> : null}
      </span>
    </Link>
  );
}

/** A dispatch: DC number, customer, what is being loaded, and its status. */
function DispatchRow({ o, linkable }: { o: OrderRow; linkable: boolean }) {
  const done = o.lines.every((l) => l.done !== undefined) ? o.lines.reduce((a, l) => a + (l.done ?? 0), 0) : undefined;
  const total = o.lines.reduce((a, l) => a + l.total, 0);
  const first = o.lines[0];
  const cls = `grid items-center gap-x-4 gap-y-1.5 rounded-[14px] bg-white p-3 ${dcCols}`;
  const body = (
    <>
      <span className="flex flex-col gap-0.5"><Mono className="truncate text-[14px] font-semibold">{o.number}</Mono><span className="text-xs text-ink-3">{day(o.date)}</span></span>
      <span className="truncate text-[13px] font-semibold">{o.party}</span>
      <span className="flex min-w-0 flex-col gap-1">
        {first && (
          <span className="flex items-baseline justify-between gap-2 text-[13px]">
            <span className="min-w-0 truncate"><strong>{first.label}</strong>{o.lines.length > 1 && <span className="text-ink-3"> +{o.lines.length - 1} more</span>}</span>
            <Mono className="flex-none text-xs">{done !== undefined && <>{done.toLocaleString()} / </>}{total.toLocaleString()} {first.uom}</Mono>
          </span>
        )}
        {done !== undefined && <ProgressBar value={done} max={Math.max(total, 1)} color={done >= total ? "#1E7A46" : "#1D4ED8"} />}
      </span>
      <span className="md:justify-self-end"><Badge tone={o.tone}>{statusWord(o.status)}</Badge></span>
    </>
  );
  return linkable && o.href ? <Link href={o.href} className={`${cls} hover:bg-canvas`}>{body}</Link> : <div className={cls}>{body}</div>;
}

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("orders");
  const sp = await searchParams;
  // New orders have their own full-screen pages; older links (Home's "Raise PO" with an item and quantity) land there too.
  if (sp.new === "po" || sp.item) redirect(href("/orders/po/new", { item: sp.item, qty: sp.qty }));
  if (sp.new === "customer") redirect("/demand/po/new");
  const canPo = can(user, "po.manage");
  const canDispatch = can(user, "dispatch.manage");
  const canCustomer = can(user, "mrp.plan");

  // In = what the plant buys (supplier POs). Out = what it sells (customer POs and the dispatches that ship them).
  // Old links used kind=po|demand|dispatch; they still land on the right side.
  const side: "in" | "out" = sp.dir === "sell" || sp.kind === "demand" || sp.kind === "dispatch" || sp.new === "dispatch" ? "out" : "in";
  const outView: "pos" | "dispatches" = sp.view === "dispatches" || sp.kind === "dispatch" || sp.new === "dispatch" ? "dispatches" : "pos";
  const sideHref = (s: "in" | "out") => (s === "in" ? "/orders" : "/orders?dir=sell");

  const [all, work] = await Promise.all([listOrders(), workOfOrders(user)]);
  const { toOrder, toApprove } = work;
  const today = new Date(new Date().toDateString());

  // Supplier POs and dispatches share the plain list filters. Status defaults to "active" so the list opens on what still needs doing.
  const state: OrderStateFilter | undefined = sp.state === "all" ? undefined : STATES.find((s) => s === sp.state) ?? "active";
  const listKind = side === "in" ? "po" : "dispatch";
  const amended = side === "in" && sp.po === "amended";
  const f: OrderFilters = {
    kind: listKind, state, amended,
    party: sp.party || undefined,
    segment: sp.seg === "AUTOMOTIVE" || sp.seg === "NON_AUTOMOTIVE" ? sp.seg : undefined,
    from: iso(sp.from), to: iso(sp.to), q: sp.q?.trim() || undefined, sort: "new",
  };
  // Newest first until a column title (or Sort, on a phone) is used. Old links say sort=old.
  const by = parseSort(sp.by ?? (sp.sort === "old" ? "date" : undefined), orderSort);
  const params = {
    dir: side === "out" ? "sell" : undefined, view: side === "out" && outView === "dispatches" ? "dispatches" : undefined,
    state: sp.state === "all" ? "all" : state === "overdue" || state === "closed" ? state : undefined,
    po: f.amended ? "amended" : undefined,
    party: f.party, seg: f.segment, from: f.from, to: f.to, q: f.q, by: sortParam(by),
  };
  const u = (over: Record<string, string | undefined>) => href("/orders", { ...params, ...over, page: undefined });

  const sideRows = filterOrders(all, { kind: listKind });
  const matched = filterOrders(all, f), filtered = by ? sortRows(matched, orderSort[by.key].of, by.dir) : matched;
  const page = paginate(filtered, Number(sp.page));
  const noState = filterOrders(all, { ...f, state: undefined });
  const nActive = noState.filter((o) => o.state !== "closed").length;
  const nOverdue = noState.filter((o) => o.state === "overdue").length;
  const nClosed = noState.filter((o) => o.state === "closed").length;
  const nAmended = sideRows.filter((o) => o.amendedUnseen).length;
  const extra = [f.party, f.segment, f.from, f.to].filter(Boolean).length;
  const filtersOn = extra + (f.q ? 1 : 0) + (f.amended ? 1 : 0) + (sp.state && sp.state !== "active" ? 1 : 0);
  const parties = orderParties(sideRows);

  // Customer POs: the same tracker as Customer demand, so a PO opens into its parts and weeks.
  const trackFilter = (TRACKER_FILTERS.find(([k]) => k === sp.state)?.[0] ?? "open") as TrackerFilter;
  const track = side === "out" && outView === "pos" ? await poTracker({ filter: trackFilter, q: sp.q?.trim() || undefined, customerId: sp.party || undefined }) : null;
  const customers = side === "out" && outView === "pos" ? await db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [];
  const drafts = track && canCustomer && !sp.q && !sp.party ? await draftPos() : [];
  const trackParams = { dir: "sell", q: sp.q?.trim() || undefined, party: sp.party || undefined, state: trackFilter === "open" ? undefined : trackFilter };
  const t = (over: Record<string, string | undefined>) => href("/orders", { ...trackParams, ...over, page: undefined });

  // Everything the pick-list form needs, loaded only when it is open.
  const panel = sp.new === "dispatch" ? (canDispatch ? "dispatch" : null) : sp.new === "import" ? ((side === "in" ? canPo : canCustomer) ? "import" : null) : null;
  const dcData = panel === "dispatch" ? await Promise.all([
    db.customer.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    db.item.findMany({ where: { category: "FG", active: true }, orderBy: { code: "asc" } }),
    db.fgBox.findMany({ where: { status: "IN_STOCK", dispatchId: null, lot: { pdiStatus: { notIn: ["PENDING", "HOLD"] } } }, select: { customerId: true, qty: true, lot: { select: { itemId: true } } } }),
    db.demandLine.findMany({ where: { type: { in: ["FIRM", "SPOT"] }, shippedQty: { lt: db.demandLine.fields.qty } }, orderBy: { dueDate: "asc" }, take: 2000 }),
  ]) : null;
  const dcParts: LineOption[] = dcData ? dcData[1].map((it) => ({ id: it.id, code: it.code, name: it.name, uom: it.uom })) : [];
  const ready: Record<string, Record<string, number>> = {};
  for (const b of dcData?.[2] ?? []) { const m = (ready[b.customerId] ??= {}); m[b.lot.itemId] = (m[b.lot.itemId] ?? 0) + b.qty; }
  const suggestions = dcData ? pickSuggestions(
    dcData[3].map((d) => ({ customerId: d.customerId, itemId: d.fgItemId, open: d.qty - d.shippedQty, due: day(d.dueDate), soon: d.dueDate.getTime() <= today.getTime() + 14 * 86_400_000 })),
    dcData[2].map((b) => ({ customerId: b.customerId, itemId: b.lot.itemId, qty: b.qty })),
  ) : [];
  const closeHref = side === "in" ? u({}) : outView === "dispatches" ? u({}) : t({});

  const btnLink = "flex min-h-10 flex-none items-center gap-1.5 whitespace-nowrap rounded-[10px] bg-accent px-3.5 text-[13px] font-semibold text-white hover:bg-accent-hover";
  const btnLink2 = "flex min-h-10 flex-none items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-border bg-white px-3.5 text-[13px] font-semibold text-ink hover:bg-canvas";
  const seg = (items: { href: string; label: string; n?: number; active: boolean }[], label: string) => (
    <nav aria-label={label} className="inline-flex shrink-0 rounded-xl border border-border bg-white p-0.5">
      {items.map((c) => (
        <Link key={c.label} href={c.href} scroll={false} aria-current={c.active ? "true" : undefined}
          className={`flex min-h-9 items-center whitespace-nowrap rounded-[10px] px-3 text-[13px] font-semibold ${c.active ? "bg-ink text-white" : "text-ink-2 hover:bg-canvas"}`}>
          {c.label}{c.n !== undefined && <span className="ml-1.5 font-mono text-[11px] opacity-70">{c.n.toLocaleString()}</span>}
        </Link>
      ))}
    </nav>
  );
  const searchBox = (placeholder: string, keep: Record<string, string | undefined>, clearHref: string) => (
    <form method="get" action="/orders" role="search" className="flex min-w-0 flex-1 basis-60 gap-1.5">
      {Object.entries(keep).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">Search</span>
        <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
        <input type="search" name="q" defaultValue={sp.q} placeholder={placeholder} enterKeyHint="search" autoComplete="off"
          className="min-h-11 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm" />
      </label>
      <ScanSearch title="Scan a part or lot" keep={keep} />
      <button className="min-h-11 cursor-pointer rounded-xl bg-ink px-3 text-sm font-semibold text-white"><span className="hidden sm:inline">Search</span><Search size={16} aria-hidden className="sm:hidden" /></button>
      {sp.q && <Link href={clearHref} className="flex min-h-11 items-center px-1 text-sm font-semibold text-accent">Clear</Link>}
    </form>
  );

  // The left panel: the two sides of the business, never mixed in one list. Its figures don't follow the search or the filters.
  const buying = filterOrders(all, { kind: "po" }), sending = filterOrders(all, { kind: "dispatch", state: "active" }).length;
  const openPo = buying.filter((o) => o.state !== "closed").length, latePo = buying.filter((o) => o.state === "overdue").length;
  const customerPos = (track && !sp.q && !sp.party ? track : await poTracker({ filter: "open" })).counts;
  // The red number is what this user can act on (workOfOrders, the same as in the menu); its parts are spelled out under the name.
  const waits = (parts: [number, string][], mine: number) => {
    const list = parts.filter(([k]) => k > 0).map(([k, what]) => `${k.toLocaleString("en-IN")} ${what}`);
    return list.length ? { note: list.join(", "), urgent: true, badge: mine || undefined } : { note: "None late" };
  };
  const rail: RailItem[] = [
    { key: "in", group: "In, what we buy", label: "Supplier POs", title: "Supplier POs", href: "/orders", count: openPo, ...waits([[latePo, "late"], [toOrder, "to order"], [toApprove, "to approve"]], work.late + toOrder + toApprove) },
    { key: "pos", group: "Out, what customers order", label: "Customer POs", title: "Customer POs", href: "/orders?dir=sell", count: customerPos.open, ...waits([[customerPos.overdue, "overdue"], [customerPos["at-risk"], "at risk"]], work.overdue + work.atRisk) },
    { key: "dispatches", group: "Out, what customers order", label: "Dispatch", title: "Dispatches", href: "/orders?dir=sell&view=dispatches", count: sending, note: sending > 0 ? "Loading now" : "Nothing loading" },
  ];
  const openKey = side === "in" ? "in" : outView;

  return (
    <RailFrame name="Orders" items={rail} open={openKey}>
      <PageHeader title={rail.find((r) => r.key === openKey)!.title}
        subtitle={side === "in"
          ? `${nActive} open, ${nOverdue} late${nAmended ? `, ${nAmended} amended and not yet seen` : ""}`
          : track ? `${track.counts.open.toLocaleString()} open, ${track.counts.overdue.toLocaleString()} overdue` : nActive > 0 ? `${nActive} loading now` : undefined}
        right={side === "in" ? (canPo || toApprove > 0) && <>
          {toApprove > 0 && <Link href="/purchase/approvals" className={btnLink2}>Orders to approve<CountPill n={toApprove} /></Link>}
          {canPo && <>
          <Link href={u({ new: "import" })} scroll={false} className={btnLink2}><Upload size={16} aria-hidden /> Import</Link>
          <Link href="/orders/po/new" className={btnLink2}><Plus size={16} aria-hidden /> New supplier PO</Link>
          <Link href="/purchase/to-order" className={btnLink}>Materials to order{toOrder > 0 && <span className="ml-1.5 rounded-full bg-warn-bg px-2 text-xs font-bold leading-5 text-warn-ink">{toOrder}</span>}</Link></>}
        </> : outView === "pos" ? canCustomer && <>
          <Link href={href("/orders", { dir: "sell", new: "import" })} scroll={false} className={btnLink2}><Upload size={16} aria-hidden /> Import</Link>
          <Link href="/demand/po/new" className={btnLink}><Plus size={16} aria-hidden /> New customer PO</Link>
        </> : canDispatch && <Link href={href("/orders", { dir: "sell", view: "dispatches", new: "dispatch" })} scroll={false} className={btnLink}><Plus size={16} aria-hidden /> New pick list</Link>} />
      {!panel && <Flash error={sp.error} ok={sp.ok} />}

      {/* Supplier POs and dispatches: a plain list with status chips and filters. */}
      {(side === "in" || outView === "dispatches") && (
        <>
          <section aria-label="Filters" className="flex flex-wrap items-center gap-2">
            {searchBox(side === "in" ? "Search PO no., supplier or item…" : "Search DC no., customer, part or vehicle…", { ...params, q: undefined }, u({ q: undefined }))}
            <div className="-mx-1 flex w-full gap-2 overflow-x-auto px-1 [scrollbar-width:none] md:w-auto">
              {seg([
                { href: u({ state: undefined, po: undefined }), label: side === "in" ? "Open" : "Loading", n: nActive, active: state === "active" && !amended },
                ...(side === "in" ? [{ href: u({ state: "overdue", po: undefined }), label: "Late", n: nOverdue, active: state === "overdue" && !amended }] : []),
                { href: u({ state: "closed", po: undefined }), label: side === "in" ? "Closed" : "Done", n: nClosed, active: state === "closed" && !amended },
                { href: u({ state: "all", po: undefined }), label: "All", n: noState.length, active: !state && !amended },
                ...(side === "in" && nAmended > 0 ? [{ href: u({ state: "all", po: "amended" }), label: "Amended", n: nAmended, active: amended }] : []),
              ], "Status")}
            </div>
            <details className="group relative flex-none">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl border border-border bg-white px-3.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                <SlidersHorizontal size={16} aria-hidden /> <span className="hidden sm:inline">Filters</span>{extra > 0 && <Badge tone="info">{extra}</Badge>}
              </summary>
              <form method="get" action="/orders" className="absolute right-0 top-full z-30 mt-2 grid w-[min(34rem,calc(100vw-2rem))] gap-3 rounded-2xl border border-border bg-white p-4 shadow-xl sm:grid-cols-2">
                {params.dir && <input type="hidden" name="dir" value={params.dir} />}
                {params.view && <input type="hidden" name="view" value={params.view} />}
                {params.state && <input type="hidden" name="state" value={params.state} />}
                {params.po && <input type="hidden" name="po" value={params.po} />}
                {f.q && <input type="hidden" name="q" value={f.q} />}
                <label className="text-[13px]">{side === "in" ? "Supplier" : "Customer"}
                  <select name="party" defaultValue={f.party ?? ""} className={inputCls}>
                    <option value="">Anyone</option>
                    {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label className="text-[13px]">Segment
                  <select name="seg" defaultValue={f.segment ?? ""} className={inputCls}>
                    <option value="">Both</option><option value="AUTOMOTIVE">Automotive</option><option value="NON_AUTOMOTIVE">Non-automotive</option>
                  </select>
                </label>
                <label className="text-[13px]">From date<input type="date" name="from" defaultValue={f.from ?? ""} className={inputCls} /></label>
                <label className="text-[13px]">To date<input type="date" name="to" defaultValue={f.to ?? ""} className={inputCls} /></label>
                <label className="text-[13px]">Sort
                  <select name="by" defaultValue={sortParam(by) ?? ""} className={inputCls}>
                    <option value="">Newest first</option><option value="date">Oldest first</option><option value="party">{side === "in" ? "Supplier" : "Customer"}, A to Z</option>
                    {side === "in" && <><option value="expected">Expected soonest</option><option value="done">Least received</option></>}<option value="-qty">Biggest quantity</option><option value="status">Status</option>
                    {by && !["date", "party", "expected", "done", "-qty", "status"].includes(sortParam(by)!) && <option value={sortParam(by)}>As sorted now</option>}
                  </select>
                </label>
                <div className="flex items-end gap-2">
                  <button className={btnCls}>Apply</button>
                  <Link href={sideHref(side) + (side === "out" ? "&view=dispatches" : "")} className={btnSecondaryCls}>Clear all</Link>
                </div>
              </form>
            </details>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
            <span>{page.total === 0 ? "Nothing here" : `Showing ${page.from}–${page.to} of ${page.total.toLocaleString()}`}{filtersOn > 0 && " (filtered)"}</span>
            {filtersOn > 0 && <Link href={sideHref(side) + (side === "out" ? "&view=dispatches" : "")} className="font-semibold text-accent">Clear filters</Link>}
          </div>

          {page.total > 0 && (
            <div className={`hidden gap-x-4 px-3 text-xs font-semibold text-ink-3 md:grid ${side === "in" ? poCols : dcCols}`}>
              {(side === "in" ? [["number", "PO"], ["party", "Supplier"], ["done", "Received / ordered"], ["expected", "Expected"], ["status", "With supplier"]] : [["number", "Dispatch"], ["party", "Customer"], ["qty", "Parts"], ["status", "Status"]]).map(([k, label], i, l) => (
                <SortLink key={k} label={label} col={k} now={by} by={orderSort} hrefFor={(sort) => u({ by: sort })} className={i === l.length - 1 ? "md:justify-self-end" : "justify-self-start"} />
              ))}
            </div>
          )}
          <div className="space-y-2">
            {page.rows.map((o) => side === "in"
              ? <PoRowView key={o.key} o={o} today={today} />
              : <DispatchRow key={o.key} o={o} linkable={canDispatch} />)}
            {page.total === 0 && (
              <Card className="space-y-1">
                <p className="text-sm text-ink-3">{filtersOn > 0 ? "Nothing matches these filters." : side === "in" ? "No supplier POs yet." : "No dispatches yet."}</p>
                {filtersOn > 0 && <Link href={sideHref(side)} className="text-sm font-semibold text-accent">Clear filters</Link>}
              </Card>
            )}
          </div>

          {page.pages > 1 && (
            <nav aria-label="Pages" className="flex items-center justify-between gap-2">
              {page.page > 1
                ? <Link href={href("/orders", { ...params, page: page.page - 1 > 1 ? String(page.page - 1) : undefined })} className={`${btnSecondaryCls} min-h-10 gap-1`}><ChevronLeft size={16} aria-hidden /> Previous</Link>
                : <span />}
              <span className="text-sm text-ink-2">Page {page.page} of {page.pages}</span>
              {page.page < page.pages
                ? <Link href={href("/orders", { ...params, page: String(page.page + 1) })} className={`${btnSecondaryCls} min-h-10 gap-1`}>Next <ChevronRight size={16} aria-hidden /></Link>
                : <span />}
            </nav>
          )}
        </>
      )}

      {/* Customer POs: each PO opens into its parts and delivery weeks. */}
      {track && (
        <>
          <section aria-label="Filters" className="flex flex-wrap items-center gap-2">
            {searchBox("Search customer PO no., customer or part…", { dir: "sell", party: trackParams.party, state: trackParams.state }, t({ q: undefined }))}
            <form method="get" action="/orders" className="flex min-w-0 max-w-full items-center gap-1.5">
              <input type="hidden" name="dir" value="sell" />
              {trackParams.q && <input type="hidden" name="q" value={trackParams.q} />}
              {trackParams.state && <input type="hidden" name="state" value={trackParams.state} />}
              <label className="sr-only" htmlFor="orders-customer">Customer</label>
              <select id="orders-customer" name="party" defaultValue={sp.party ?? ""} className="min-h-11 min-w-0 max-w-full rounded-xl border border-border bg-white px-3 text-sm">
                <option value="">All customers</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <button className={btnSecondaryCls}>Show</button>
            </form>
            <div className="-mx-1 flex w-full gap-2 overflow-x-auto px-1 [scrollbar-width:none] md:w-auto">
              {seg(TRACKER_FILTERS.map(([k, label]) => ({ href: t({ state: k === "open" ? undefined : k }), label, n: track.counts[k], active: k === trackFilter })), "PO status")}
            </div>
          </section>
          <CustomerPoDrafts drafts={drafts} title="Draft POs, not confirmed" />
          <PoTrackerList key={`${trackFilter}|${sp.q}|${sp.party}`} rows={track.rows.map(summaryOf)} today={new Date().toISOString().slice(0, 10)} />
        </>
      )}

      {panel === "dispatch" && dcData && (
        <SidePanel title="New pick list" subtitle="Choose the customer, then the parts to load" closeHref={closeHref}>
          <Flash error={sp.error} />
          <Card className="space-y-3">
            <NewPickListForm action={createPickList} first={sp.customer} customers={dcData[0].map((c) => ({ id: c.id, name: c.name }))} parts={dcParts} ready={ready} suggestions={suggestions} />
          </Card>
        </SidePanel>
      )}
      {panel === "import" && side === "in" && (
        <SidePanel title="Import supplier POs" subtitle="For POs raised in another tool or tracked in a spreadsheet" closeHref={closeHref}>
          <Flash error={sp.error} />
          <Card>
            <Form action={importPoFile} className="space-y-3">
              <p className="text-sm text-ink-2">Upload a .csv or .xlsx (up to 5 MB). A file with any bad row is rejected as a whole, so nothing half-loads, and every problem is listed with its row number.</p>
              <label className="block text-[13px] font-semibold">File
                <input name="file" type="file" accept=".csv,.xlsx" required className={`${inputCls} bg-white py-2.5 file:mr-3`} />
              </label>
              <p className="text-xs text-ink-3">
                Columns: <b>po_ref</b>, <b>supplier_code</b>, <b>item_code</b>, <b>qty</b>, price, expected_date, segment. One row per PO line; rows with the same supplier and po_ref become one PO.
                Blank prices use the price master. A PO already loaded (same supplier and reference) is skipped, so re-uploading is safe.{" "}
                <DownloadLink href="/api/v1/po-template">Download a template</DownloadLink>
              </p>
              <button className={`${btnCls} w-full md:w-auto`}>Upload &amp; import POs</button>
            </Form>
          </Card>
        </SidePanel>
      )}
      {panel === "import" && side === "out" && (
        <SidePanel title="Import customer orders" subtitle="Firm orders, spot orders and forecast from a spreadsheet" closeHref={closeHref}>
          <Flash error={sp.error} />
          <Card>
            <Form action={importCustomerFile} className="space-y-3">
              <p className="text-sm text-ink-2">Upload a .csv or .xlsx (up to 5 MB). A file with any bad row is rejected as a whole, so nothing half-loads, and every problem is listed with its row number.</p>
              <label className="block text-[13px] font-semibold">File
                <input name="file" type="file" accept=".csv,.xlsx" required className={`${inputCls} bg-white py-2.5 file:mr-3`} />
              </label>
              <label className="flex items-start gap-2 text-[13px]">
                <input name="replaceForecast" type="checkbox" defaultChecked className="mt-0.5 size-5 accent-[#c2410c]" />
                New forecast replaces the old forecast for the same customer and part (firm and spot orders are kept)
              </label>
              <p className="text-xs text-ink-3">
                Columns: <b>customer_code</b>, <b>part_code</b>, <b>due_date</b>, <b>qty</b>, type (FORECAST, FIRM or SPOT; blank means FIRM), po_ref (the customer&apos;s own PO number, optional). Dates are read day-first.{" "}
                <DownloadLink href="/api/v1/demand-template">Download a template</DownloadLink>
              </p>
              <button className={`${btnCls} w-full md:w-auto`}>Upload &amp; import orders</button>
            </Form>
          </Card>
        </SidePanel>
      )}
    </RailFrame>
  );
}

import { ScanSearch } from "@/components/scan-search";
import { Form } from "@/components/form";
import { db } from "@/server/db";
import { DownloadLink } from "@/components/download-link";
import { requireView, requirePermission, runAction } from "@/server/auth/guard";
import { importDemand, orderFormOptions, undoImport } from "@/server/services/demand";
import { MAX_UPLOAD_BYTES, parseDemandRows, readSpreadsheet } from "@/server/services/demand-import";
import { DomainError } from "@/server/services/inventory";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { href } from "@/lib/url";
import { SidePanel } from "@/components/side-panel";
import { DemandTimeline } from "@/components/demand-timeline";
import { NewCustomerOrderForm } from "@/components/order-lines";
import { addCustomerOrder, removeCustomerOrderLine } from "../orders/customer-order-actions";
import { canView } from "@/server/auth/permissions";
import { Plus, Search, Upload } from "lucide-react";
import Link from "next/link";
import { Card, Mono, PageHeader } from "@/components/ui";
import { poTracker, summaryOf, TRACKER_FILTERS, type TrackerFilter } from "@/server/services/po-tracker";
import { draftPos } from "@/server/services/customer-po";
import { CustomerPoDrafts } from "@/components/customer-po-drafts";
import { PoTrackerList } from "@/components/po-tracker";
import { DEMAND_STATUSES, DEMAND_TYPES, demandFilter, demandLines, timelineTree } from "@/server/services/demand-view";

export const instant = false;

async function upload(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  let msg = "";
  return runAction("/demand", () => msg, async () => {
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new DomainError("Choose a .csv or .xlsx file first.", ["file"]);
    if (file.size > MAX_UPLOAD_BYTES) throw new DomainError("File is larger than 5 MB.");
    let rows;
    try {
      rows = await readSpreadsheet(Buffer.from(await file.arrayBuffer()), file.name);
    } catch (e) {
      throw new DomainError(e instanceof Error ? e.message : "Could not read the file.");
    }
    const parsed = parseDemandRows(rows);
    const r = await importDemand({
      fileName: file.name, rows: parsed.ok, rowErrors: parsed.errors, replaceForecast: formData.get("replaceForecast") === "on", userId: user.id,
    });
    msg = `Imported ${r.imported} demand line${r.imported === 1 ? "" : "s"}${r.replaced ? `, replacing ${r.replaced} older forecast line${r.replaced === 1 ? "" : "s"}` : ""}.`;
  });
}

async function undo(formData: FormData) {
  "use server";
  await requirePermission("mrp.plan");
  let n = 0;
  return runAction("/demand", () => `Removed ${n} line${n === 1 ? "" : "s"} from that upload.`, async () => {
    n = await undoImport(String(formData.get("importId")));
  });
}

type Search = { error?: string; ok?: string; q?: string; type?: string; status?: string; view?: string; new?: string; state?: string; };

export default async function DemandPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("demand");
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  const filter = demandFilter(sp), kind = filter.type, status = filter.status === "ship" ? undefined : filter.status;
  // POs is the default; the timeline is a tap away, and the side panels open over it.
  const view = sp.view === "timeline" || sp.new ? "timeline" : "po";
  const today = new Date().toISOString().slice(0, 10);
  if (view === "po") return <PoView sp={sp} q={q} today={today} />;

  const orderForm = sp.new === "order" ? await orderFormOptions() : null;
  const [shown, imports] = await Promise.all([
    demandLines(filter),
    sp.new === "uploads" ? db.demandImport.findMany({ orderBy: { createdAt: "desc" }, take: 12 }) : Promise.resolve([]),
  ]);
  const params = { q, type: kind, status, view };
  const u = (over: Record<string, string | undefined>) => href("/demand", { ...params, ...over });
  const closeHref = href("/demand", params);
  const left = (t: string) => shown.filter((l) => l.type === t).reduce((a, l) => a + Math.max(l.qty - (t === "FORECAST" ? 0 : l.shipped), 0), 0).toLocaleString("en-IN");
  const canUpload = true; // the page itself needs the planning permission (requireView)

  const seg = (list: { href: string; label: string; active: boolean }[]) => (
    <nav className="inline-flex shrink-0 rounded-xl border border-border bg-white p-0.5">
      {list.map((c) => (
        <Link key={c.label} href={c.href} scroll={false} aria-current={c.active ? "true" : undefined}
          className={`flex min-h-9 items-center whitespace-nowrap rounded-[10px] px-3 text-[13px] font-semibold ${c.active ? "bg-ink text-white" : "text-ink-2 hover:bg-canvas"}`}>{c.label}</Link>
      ))}
    </nav>
  );
  const btnLink = "flex min-h-10 flex-none items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3.5 text-[13px] font-semibold";

  return (
    // Laptop: one screen, only the timeline scrolls. Phone: the page scrolls with the filter bar pinned.
    <div className="flex flex-col gap-3 md:h-[calc(100dvh-7.5rem)] md:min-h-96">
      <PageHeader eyebrow="SET UP" title="Customer demand" subtitle="What each customer is waiting for, and when it is due">
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 [scrollbar-width:none]">
          <Link href={href("/demand", { ...params, new: "order" })} scroll={false} className={`${btnLink} bg-accent text-white hover:bg-accent-hover`}><Plus size={16} aria-hidden /> New customer order</Link>
          {canUpload && <Link href={href("/demand", { ...params, new: "upload" })} scroll={false} className={`${btnLink} border border-border-strong bg-surface text-ink`}><Upload size={16} aria-hidden /> Upload demand and forecast</Link>}
          <Link href={href("/demand", { ...params, new: "uploads" })} scroll={false} className={`${btnLink} border border-border-strong bg-surface text-ink`}>Recent uploads</Link>
        </div>
      </PageHeader>
      {!sp.new && <Flash error={sp.error} ok={sp.ok} />}

      <section aria-label="Filters" className="sticky top-14 z-20 -mx-4 flex flex-none flex-wrap items-center gap-2 bg-canvas px-4 py-2 md:static md:mx-0 md:bg-transparent md:p-0">
        <form method="get" action="/demand" role="search" className="order-1 flex min-w-0 flex-1 basis-40 gap-1.5 md:basis-56">
          {Object.entries({ ...params, q: undefined }).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search customer or part</span>
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input type="search" name="q" defaultValue={q} placeholder="Search customer or part…" enterKeyHint="search" autoComplete="off" className="min-h-11 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm" />
          </label>
          <ScanSearch title="Scan a part" keep={{ ...params, q: undefined }} />
          <button className="min-h-11 cursor-pointer rounded-xl bg-ink px-3 text-sm font-semibold text-white"><span className="hidden sm:inline">Search</span><Search size={16} aria-hidden className="sm:hidden" /></button>
          {q && <Link href={u({ q: undefined })} className="flex min-h-11 items-center px-1 text-sm font-semibold text-accent">Clear</Link>}
        </form>
        <div className="order-2 -mx-1 flex w-full gap-2 overflow-x-auto px-1 [scrollbar-width:none] md:w-auto md:max-w-full">
          {seg([{ href: u({ type: undefined }), label: "All types", active: !kind }, ...DEMAND_TYPES.map((t) => ({ href: u({ type: t }), label: t[0] + t.slice(1).toLowerCase(), active: kind === t }))])}
          {seg(DEMAND_STATUSES.map(([k, label]) => ({ href: u({ status: k === "ship" ? undefined : k }), label, active: filter.status === k })))}
          {seg([{ href: href("/demand", { q }), label: "POs", active: false }, { href: u({ view: "timeline" }), label: "Timeline", active: true }])}
        </div>
      </section>

      <div className="flex flex-none flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-ink-3">
        <span>
          {shown.length.toLocaleString("en-IN")} order line{shown.length === 1 ? "" : "s"}. To send: <b className="text-ink-2">{left("FIRM")}</b> firm, <b className="text-ink-2">{left("SPOT")}</b> spot. Forecast: <b className="text-ink-2">{left("FORECAST")}</b>.
          {(filter.status === "shipped" || filter.status === "all") && " Shipped orders are shown for 90 days."}
        </span>
        <span className="flex gap-3 font-semibold text-accent print:hidden"><DownloadLink href="/api/v1/export/demand?format=xlsx">Excel</DownloadLink><DownloadLink href="/api/v1/export/demand?format=csv">CSV</DownloadLink></span>
      </div>

      <DemandTimeline key={`${q}|${kind}|${status}`} customers={timelineTree(shown, today)} query={new URLSearchParams(Object.entries({ q, type: kind, status }).filter((e): e is [string, string] => !!e[1])).toString()} today={today} canOpenOrders={canView(user, "orders")} canOpenMrp={canView(user, "mrp")} removeAction={removeCustomerOrderLine} backHref={closeHref} />

      {sp.new === "order" && orderForm && (
        <SidePanel title="New customer order" subtitle="The customer's PO: a line for each part, each with its own due date" closeHref={closeHref}>
          <Flash error={sp.error} />
          <Card className="space-y-3">
            <NewCustomerOrderForm action={addCustomerOrder} customers={orderForm.customers} parts={orderForm.parts} today={today} back={closeHref} />
          </Card>
        </SidePanel>
      )}
      {sp.new === "upload" && (
        <SidePanel title="Upload demand and forecast" subtitle="One file with firm orders, spot orders and forecast" closeHref={closeHref}>
          <Flash error={sp.error} />
          <Card className="space-y-4">
            <Form action={upload} className="space-y-3">
              <label className="block text-[13px] font-semibold">Demand and forecast file (.csv or .xlsx, up to 5 MB)
                <input name="file" type="file" accept=".csv,.xlsx" required className={`${inputCls} py-2.5 file:mr-3`} />
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input name="replaceForecast" type="checkbox" defaultChecked className="mt-0.5 size-5 accent-[#c2410c]" />
                New forecast replaces the old forecast for the same customer and part (firm and spot orders are kept)
              </label>
              <button className={`${btnCls} w-full md:w-auto`}>Upload &amp; import</button>
            </Form>
            <div className="space-y-1.5 rounded-xl bg-canvas p-3.5 text-xs text-ink-2">
              <div className="flex flex-wrap items-center justify-between gap-2"><b className="text-[13px] text-ink">The file</b><DownloadLink href="/api/v1/demand-template"><span className="font-semibold text-accent">Download a template</span></DownloadLink></div>
              <p>Columns: <b>customer_code</b>, <b>part_code</b>, <b>due_date</b>, <b>qty</b>, <b>type</b> (FORECAST, FIRM or SPOT; blank means FIRM), and optionally <b>po_ref</b> (the customer&apos;s own PO number).</p>
              <p>Dates are read day-first (05/11/2026 is 5 November). A file with any bad row is rejected as a whole and every problem is listed with its row number, so nothing half-loads. Materials to buy uses these lines to work out what to make and buy.</p>
            </div>
          </Card>
        </SidePanel>
      )}
      {sp.new === "uploads" && (
        <SidePanel title="Recent uploads" subtitle="Remove an upload to take its lines back out" closeHref={closeHref}>
          <Flash error={sp.error} ok={sp.ok} />
          <Card className="p-0">
            <ul className="divide-y divide-line text-sm">
              {imports.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span className="min-w-0"><span className="block truncate font-semibold">{i.fileName}</span><span className="text-xs text-ink-3"><Mono>{i.createdAt.toISOString().slice(0, 16).replace("T", " ")}</Mono> · {i.rowCount} rows{i.replaced ? ` · replaced ${i.replaced}` : ""}</span></span>
                  <Form action={undo}><input type="hidden" name="importId" value={i.id} /><button className="min-h-9 cursor-pointer text-xs font-semibold text-danger">Remove this upload</button></Form>
                </li>
              ))}
              {imports.length === 0 && <li className="px-4 py-3 text-ink-3">No uploads yet.</li>}
            </ul>
          </Card>
        </SidePanel>
      )}
    </div>
  );
}

/** The PO tracker: every customer PO, most urgent first, each opening to its parts. */
async function PoView({ sp, q, today }: { sp: Search; q?: string; today: string }) {
  const filter = (TRACKER_FILTERS.find(([f]) => f === sp.state)?.[0] ?? "open") as TrackerFilter;
  const [{ rows, counts }, drafts] = await Promise.all([poTracker({ filter, q }), draftPos()]);
  const u = (over: Record<string, string | undefined>) => href("/demand", { q, state: filter === "open" ? undefined : filter, ...over });
  const btnLink = "flex min-h-10 flex-none items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3.5 text-[13px] font-semibold";
  const seg = (list: { href: string; label: string; active: boolean }[]) => (
    <nav className="inline-flex shrink-0 rounded-xl border border-border bg-white p-0.5">
      {list.map((c) => (
        <Link key={c.label} href={c.href} scroll={false} aria-current={c.active ? "true" : undefined}
          className={`flex min-h-9 items-center whitespace-nowrap rounded-[10px] px-3 text-[13px] font-semibold ${c.active ? "bg-ink text-white" : "text-ink-2 hover:bg-canvas"}`}>{c.label}</Link>
      ))}
    </nav>
  );
  return (
    <div className="space-y-3">
      <PageHeader eyebrow="SET UP" title="Customer demand" subtitle={`${counts.open.toLocaleString("en-IN")} open PO${counts.open === 1 ? "" : "s"}${counts.overdue ? ` · ${counts.overdue.toLocaleString("en-IN")} overdue` : ""}`}>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 [scrollbar-width:none]">
          <Link href="/demand/po/new" className={`${btnLink} bg-accent text-white hover:bg-accent-hover`}><Plus size={16} aria-hidden /> New Customer PO</Link>
          <Link href={href("/demand", { view: "timeline", new: "upload" })} scroll={false} className={`${btnLink} border border-border-strong bg-surface text-ink`}><Upload size={16} aria-hidden /> Upload demand and forecast</Link>
        </div>
      </PageHeader>
      <Flash error={sp.error} ok={sp.ok} />
      <section aria-label="Filters" className="flex flex-wrap items-center gap-2">
        <form method="get" action="/demand" role="search" className="flex min-w-0 flex-1 basis-56 gap-1.5">
          {filter !== "open" && <input type="hidden" name="state" value={filter} />}
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search PO, customer or part</span>
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input type="search" name="q" defaultValue={q} placeholder="Search PO number, customer or part…" enterKeyHint="search" autoComplete="off" className="min-h-11 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm" />
          </label>
          <button className="min-h-11 cursor-pointer rounded-xl bg-ink px-3 text-sm font-semibold text-white">Search</button>
          {q && <Link href={u({ q: undefined })} className="flex min-h-11 items-center px-1 text-sm font-semibold text-accent">Clear</Link>}
        </form>
        <div className="-mx-1 flex w-full gap-2 overflow-x-auto px-1 [scrollbar-width:none] md:w-auto">
          {seg(TRACKER_FILTERS.map(([f, label]) => ({ href: u({ state: f === "open" ? undefined : f }), label: `${label} ${counts[f].toLocaleString("en-IN")}`, active: f === filter })))}
          {seg([{ href: u({}), label: "POs", active: true }, { href: href("/demand", { view: "timeline", q }), label: "Timeline", active: false }])}
        </div>
      </section>
      {!q && <CustomerPoDrafts drafts={drafts} title="Draft POs, not confirmed" />}
      <PoTrackerList key={`${filter}|${q}`} rows={rows.map(summaryOf)} today={today} />
    </div>
  );
}

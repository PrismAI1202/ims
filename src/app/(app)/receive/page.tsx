import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { ActionButton, actionButton, rowAction } from "@/components/action-button";
import { CoaRef } from "@/components/coa-ref";
import { Flash } from "@/components/flash";
import { Form } from "@/components/form";
import { QcQueueTable, QcReportTable } from "@/components/qc-tables";
import { ReceiveFrame } from "@/components/receive/receive-frame";
import { SearchBar } from "@/components/search-bar";
import { Badge, DataTable, Mono, PageHeader, ScrollArea } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { fmtDate, plantDay } from "@/lib/plant-time";
import { checkHref, returnTo } from "@/lib/quality-tabs";
import { ARRIVAL_FILTERS, arrivalFilter, daysBetween, inFilter, receiveHref, receiveTab, type ArrivalFilter } from "@/lib/receive";
import { waitingOf } from "@/lib/staging";
import { href, matches } from "@/lib/url";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { QUEUES, qcReports } from "@/server/services/quality";
import { arrivals, returnNotes, type ArrivalRow } from "@/server/services/receiving";
import type { HomeUser } from "@/components/home/types";
import { CheckDetail } from "../quality/check";
import { ReportDetail } from "../quality/report";
import { sentBack } from "./actions";

export const instant = false;

type Search = { tab?: string; show?: string; q?: string; lot?: string; report?: string; from?: string; error?: string; ok?: string };
const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const TITLE = {
  deliveries: ["Receive goods", "Trucks at the dock, and the supplier orders still to come. QA checks the goods before the GRN."],
  checks: ["Stock to check", "Lots already in staging that QA has to decide on: received before, or stopped by QA."],
  returns: ["Send back", "Rejected goods on their way to the supplier, each with its debit note."],
  grns: ["GRNs", "What was received, newest first."],
  reports: ["IQC reports", "Every incoming check of the last 90 days."],
} as const;

/** Receive goods: supplier PO, arrival, IQC at the dock, GRN. What is still to come and what stands at the dock is one list; the rest are its records. */
export default async function Receive({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("grn"), sp = await searchParams, tab = receiveTab(sp.tab), q = sp.q?.trim() || undefined, [title, sub] = TITLE[tab];
  return (
    <ReceiveFrame user={user} open={tab}>
      <PageHeader title={title} subtitle={sub} right={tab === "deliveries" && (can(user, "grn.create") || can(user, "qc.inspect")) && <Link href="/receive/new" className={actionButton("main")}><Plus size={18} aria-hidden />Record arrival</Link>} />
      <Flash error={sp.error} ok={sp.ok} />
      {tab === "deliveries" ? <Deliveries user={user} q={q} show={arrivalFilter(sp.show)} /> : tab === "checks" ? <Checks user={user} q={q} lot={sp.lot} from={returnTo(sp.from)} /> : tab === "returns" ? <Returns user={user} q={q} />
        : tab === "grns" ? <Grns user={user} q={q} /> : <Reports user={user} q={q} report={sp.report} />}
    </ReceiveFrame>
  );
}

const rowCls = "grid items-center gap-x-5 gap-y-2 px-4 py-3.5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.7fr)_minmax(0,1fr)_9rem]";

function stateOf(r: ArrivalRow, today: string): { text: string; tone: "ok" | "warn" | "danger" | "info" | "neutral"; sub: string } {
  if (r.state === "iqc") return { text: r.checked ? `IQC ${r.checked} of ${r.total}` : "At dock", tone: "warn", sub: `Here ${waitingOf(r.arrivedAt!).label}` };
  if (r.state === "grn") return { text: "IQC done", tone: "ok", sub: `Here ${waitingOf(r.arrivedAt!).label}` };
  if (!r.due) return { text: "No date", tone: "neutral", sub: "No date agreed" };
  const late = daysBetween(r.due, today);
  return r.state === "overdue" ? { text: `${late} day${late === 1 ? "" : "s"} late`, tone: "danger", sub: `Was due ${fmtDate(r.due)}` } : r.state === "today" ? { text: "Due today", tone: "info", sub: fmtDate(r.due) } : { text: `Due ${fmtDate(r.due)}`, tone: "neutral", sub: `In ${-late} day${late === -1 ? "" : "s"}` };
}

async function Deliveries({ user, q, show }: { user: HomeUser; q?: string; show: ArrivalFilter }) {
  const all = await arrivals(), today = plantDay(new Date().getTime()), checks = can(user, "qc.inspect"), receives = can(user, "grn.create");
  const base = all.filter((r) => matches(q, r.supplier, r.poNumber, r.entryNumber, r.vehicle, r.invoice, ...r.items.flatMap((i) => [i.code, i.name]))), rows = base.filter((r) => inFilter(r.state, show));
  const n = (f: ArrivalFilter) => base.filter((r) => inFilter(r.state, f)).length, u = (f: ArrivalFilter) => href("/receive", { q, show: f === "all" ? undefined : f });
  const tiles = [
    { key: "dock", label: "At the dock", note: "Checked first, then the GRN", tone: "text-warn-ink" }, { key: "overdue", label: "Overdue", note: "Should have come already", tone: "text-danger-ink" }, { key: "today", label: "Due today", note: "Expected before the day ends", tone: "text-primary-ink" },
  ] as const;
  // What this person can do with a row; someone who can't still opens a delivery to look.
  const next = (r: ArrivalRow) => r.state === "iqc" ? (checks ? (r.checked ? "Continue IQC" : "Start IQC") : "Open") : r.state === "grn" ? (receives ? "Create GRN" : "Open") : checks || receives ? (r.part ? "Receive balance" : "Receive") : null;
  return (
    <>
      <nav aria-label="What needs you" className="grid grid-cols-3 gap-2.5 md:gap-3">
        {tiles.map((t) => (
          <Link key={t.key} href={u(show === t.key ? "all" : t.key)} scroll={false} aria-current={show === t.key ? "true" : undefined} className={cn("rounded-[10px] border bg-surface p-3 md:p-4", show === t.key ? "border-primary bg-primary-soft/40" : "border-line hover:bg-surface-sunken/60")}>
            <span className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="text-sm font-semibold md:text-[15px]">{t.label}</span><span className={cn("text-2xl font-semibold tabular-nums", n(t.key) ? t.tone : "text-ok-ink")}>{n(t.key)}</span></span>
            <span className="hidden text-sm text-ink-2 md:block">{t.note}</span>
          </Link>
        ))}
      </nav>
      <section aria-label="Filters" className="space-y-3">
        <SearchBar q={q} keep={{ show: show === "all" ? undefined : show }} clearHref={href("/receive", { show: show === "all" ? undefined : show })} placeholder="Supplier, PO, item or vehicle number" scan={{ title: "Scan a PO, invoice or item", inside: true }} />
        <nav aria-label="When" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {ARRIVAL_FILTERS.map((f) => <Link key={f.key} href={u(f.key)} scroll={false} aria-current={show === f.key ? "true" : undefined} className={cn("flex min-h-11 flex-none items-center gap-2 whitespace-nowrap rounded-full border px-4 text-[15px] font-semibold", show === f.key ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface text-ink hover:bg-surface-sunken")}>{f.label} <span className="font-medium opacity-80">{n(f.key)}</span></Link>)}
        </nav>
      </section>
      <div role="region" aria-label="Deliveries" tabIndex={0} className="overflow-y-auto overscroll-contain rounded-[10px] border border-line bg-surface focus-visible:outline-2 focus-visible:outline-focus md:max-h-[max(24rem,calc(100dvh-17rem))]">
        <div className={cn(rowCls, "sticky top-0 z-10 hidden border-b border-line bg-surface-sunken py-2 text-sm font-semibold text-ink-2 md:grid")}><span>Supplier and PO</span><span>Items</span><span>When</span><span /></div>
        <ul className="divide-y divide-line">
          {rows.map((r) => {
            const s = stateOf(r, today), act = next(r), body = (
              <>
                <span className="flex min-w-0 items-start justify-between gap-3 md:block"><span className="min-w-0"><span className="block truncate text-[15px] font-semibold">{r.supplier}</span><span className="block text-sm text-ink-2">{r.poNumber}{r.vehicle && <> · {r.vehicle}</>}</span></span><span className="flex-none md:hidden"><Badge tone={s.tone}>{s.text}</Badge></span></span>
                <span className="min-w-0 text-sm text-ink-2">{r.items.slice(0, 2).map((i, k) => <span key={k} className="flex items-baseline justify-between gap-3"><span className="truncate"><b className="font-semibold text-ink">{i.code}</b> {i.name !== i.code && i.name}</span><span className="flex-none tabular-nums text-ink">{nf(i.qty)} {i.uom}</span></span>)}{r.items.length > 2 && <span className="block">and {r.items.length - 2} more</span>}</span>
                <span className="max-md:hidden"><Badge tone={s.tone}>{s.text}</Badge><span className="mt-0.5 block text-sm text-ink-2">{s.sub}</span></span>
                <span className="flex items-center justify-between gap-3 md:justify-end"><span className="text-sm text-ink-2 md:hidden">{s.sub}</span>{act && <span className={rowAction(act === "Open" ? "text" : "soft")}>{act}<ChevronRight size={16} aria-hidden /></span>}</span>
              </>
            );
            return <li key={r.key}>{act ? <Link href={r.href} className={cn(rowCls, "hover:bg-surface-sunken/60")}>{body}</Link> : <div className={rowCls}>{body}</div>}</li>;
          })}
          {rows.length === 0 && <li className="p-6 text-center text-[15px] text-ink-2">{q ? "Nothing matches the search." : show === "dock" ? "No truck is at the dock." : "Nothing here."}</li>}
        </ul>
      </div>
    </>
  );
}

async function Checks({ user, q, lot, from }: { user: HomeUser; q?: string; lot?: string; from?: string }) {
  const base = receiveHref("checks");
  if (lot) return <CheckDetail tab="inward" id={lot} user={user} mayCheck={can(user, "qc.inspect")} back={from ?? base} />;
  const rows = (await QUEUES.IQC()).filter((r) => r.kind !== "rejected" && matches(q, r.lotNumber, r.code, r.name, r.from, r.ref));
  return (
    <div className="space-y-3">
      <SearchBar q={q} keep={{ tab: "checks" }} clearHref={base} placeholder="Search lot, item or supplier" scan={{ param: "lot", title: "Scan a lot tag", hint: "Opens that lot's check.", inside: true }} />
      <ScrollArea label="Waiting for IQC"><QcQueueTable rows={rows} base={base} fromLabel="Supplier" refLabel="GRN" now={new Date()} /></ScrollArea>
    </div>
  );
}

async function Returns({ user, q }: { user: HomeUser; q?: string }) {
  const sends = can(user, "rtv.manage"), base = receiveHref("returns");
  const [queue, notes] = await Promise.all([QUEUES.IQC(), returnNotes()]);
  const lots = queue.filter((r) => r.kind === "rejected" && matches(q, r.lotNumber, r.code, r.name, r.from)), mine = notes.filter((r) => matches(q, r.rtvNumber, r.debitNote, r.supplier, r.code, r.name, r.lotNumber));
  const held = mine.filter((r) => !r.sentAt), sent = mine.filter((r) => r.sentAt);
  const card = "rounded-[10px] border border-line bg-surface", h2 = "text-[19px] font-semibold";
  return (
    <div className="space-y-6">
      <SearchBar q={q} keep={{ tab: "returns" }} clearHref={base} placeholder="Search supplier, item, return or debit note" />
      {held.length > 0 && (
        <section aria-label="In the reject area" className="space-y-3">
          <h2 className={h2}>In the reject area <span className="font-normal text-ink-2">{held.length}</span></h2>
          <ul className={cn(card, "divide-y divide-line")}>
            {held.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3.5">
                <span className="min-w-0 flex-[1_1_18rem]"><span className="block text-[15px] font-semibold">{r.code} <span className="text-danger-ink">{nf(r.qty)} {r.uom}</span></span><span className="block text-sm text-ink-2">{r.supplier} · {r.reason}</span><span className="block text-sm text-ink-2">{r.rtvNumber} · since {day(r.at)}</span></span>
                <span className="flex flex-wrap gap-2 max-md:w-full max-md:[&>*]:flex-1">{sends && <Link href={`/rtv/${r.id}/debit-note`} className={rowAction("text")}>Debit note</Link>}{sends && <Form action={sentBack}><input type="hidden" name="id" value={r.id} /><ActionButton type="submit" level="soft" className="w-full">It has left</ActionButton></Form>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {lots.length > 0 && (
        <section aria-label="Rejected in staging" className="space-y-3">
          <h2 className={h2}>Rejected in staging <span className="font-normal text-ink-2">{lots.length}</span></h2>
          <ul className={cn(card, "divide-y divide-line")}>
            {lots.map((r) => (
              <li key={r.key}><Link href={checkHref("inward", r.key)} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3.5 hover:bg-surface-sunken/60">
                <span className="min-w-0 flex-[1_1_18rem]"><span className="block text-[15px] font-semibold">{r.code} <span className="text-danger-ink">{nf(r.qty)} {r.uom}</span></span><span className="block text-sm text-ink-2">{r.from} · {r.lotNumber}</span></span>
                <span className={rowAction("soft")}>{sends ? "Return it" : "Open"}<ChevronRight size={16} aria-hidden /></span>
              </Link></li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Sent back" className="space-y-3">
        <h2 className={h2}>Sent back <span className="font-normal text-ink-2">last 90 days</span></h2>
        <DataTable scroll>
          <thead><tr><th>Return</th><th>Supplier</th><th>Item</th><th className="text-right">Quantity</th><th>Reason</th><th data-sort-default="desc">Left on</th><th>Debit note</th></tr></thead>
          <tbody>
            {sent.map((r) => <tr key={r.id}><td><Mono>{r.rtvNumber}</Mono></td><td>{r.supplier}</td><td className="font-semibold">{r.code}</td><td className="text-right" data-sort={r.qty}>{nf(r.qty)} {r.uom}</td><td>{r.reason}</td><td data-sort={r.sentAt!.getTime()}>{day(r.sentAt!)}</td><td>{sends ? <Link href={`/rtv/${r.id}/debit-note`} className="font-semibold text-primary-ink underline">{r.debitNote}</Link> : <Mono>{r.debitNote}</Mono>}</td></tr>)}
            {sent.length === 0 && <tr><td colSpan={7} className="text-ink-2">{held.length + lots.length ? "None yet." : "Nothing was rejected."}</td></tr>}
          </tbody>
        </DataTable>
      </section>
    </div>
  );
}

async function Grns({ user, q }: { user: HomeUser; q?: string }) {
  // The search is the database's, so an old GRN is found too.
  const has = q && { contains: q, mode: "insensitive" as const };
  const rows = await db.grn.findMany({
    where: has ? { OR: [{ grnNumber: has }, { po: { poNumber: has } }, { po: { supplier: { name: has } } }, { gateEntry: { vehicleNumber: has } }, { gateEntry: { invoiceNumber: has } }, { lines: { some: { lots: { some: { lotNumber: has } } } } }, { lines: { some: { poLine: { item: { code: has } } } } }] } : {},
    orderBy: { createdAt: "desc" }, take: 100, include: { po: { include: { supplier: true } }, gateEntry: { include: { lines: { select: { id: true }, take: 1 } } }, lines: { include: { lots: { where: { parentLotId: null }, take: 1, include: { item: true } } } } },
  });
  const orders = canView(user, "orders");
  return (
    <div className="space-y-3">
      <SearchBar q={q} keep={{ tab: "grns" }} clearHref={receiveHref("grns")} placeholder="Search GRN, PO, supplier, vehicle, invoice, lot or item" scan={{ title: "Scan a lot tag", inside: true }} />
      <DataTable scroll>
        <thead><tr><th>GRN</th><th data-sort-default="desc">Received</th><th>Supplier</th><th>PO</th><th>Vehicle and invoice</th><th>Received lots</th><th>COA</th></tr></thead>
        <tbody>
          {rows.map((g) => (
            <tr key={g.id}>
              <td className="whitespace-nowrap font-semibold">{g.gateEntry?.lines.length ? <Link href={`/receive/${g.gateEntry.id}`} className="text-primary-ink underline">{g.grnNumber}</Link> : g.grnNumber}</td>
              <td className="whitespace-nowrap" data-sort={g.createdAt.getTime()}>{day(g.createdAt)}</td><td>{g.po.supplier.name}</td><td className="whitespace-nowrap">{orders ? <Link href={`/purchase/${g.poId}`} className="text-primary-ink underline">{g.po.poNumber}</Link> : g.po.poNumber}</td>
              <td className="whitespace-nowrap"><span className="block">{g.gateEntry?.vehicleNumber ?? "—"}</span><span className="block text-ink-2">{g.gateEntry?.invoiceNumber}</span></td>
              <td>{g.lines.flatMap((l) => l.lots).map((l) => <span key={l.id} className="block"><b className="font-semibold">{l.item.code}</b> <span className="whitespace-nowrap">{nf(Number(l.receivedQty))} {l.item.uom}</span> <span className="block whitespace-nowrap text-ink-2">{l.lotNumber}</span></span>)}</td>
              <td><span className="block max-w-36 truncate" title={g.coaUrl ?? undefined}><CoaRef value={g.coaUrl} /></span></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={7} className="text-ink-2">{q ? "No GRN matches." : "No GRNs yet."}</td></tr>}
        </tbody>
      </DataTable>
    </div>
  );
}

async function Reports({ user, q, report }: { user: HomeUser; q?: string; report?: string }) {
  const base = receiveHref("reports");
  if (report) return <ReportDetail stage="IQC" id={report} back={base} backLabel="Back to IQC reports" canReturn={can(user, "rtv.manage")} canEdit={can(user, "qc.inspect")} />;
  const rows = (await qcReports("IQC")).filter((r) => matches(q, r.lotNumber, r.code, r.name, r.reportNumber, r.remarks));
  return (
    <div className="space-y-3">
      <SearchBar q={q} keep={{ tab: "reports" }} clearHref={base} placeholder="Search report, lot or item" />
      <ScrollArea label="IQC reports"><QcReportTable rows={rows} base={base} /></ScrollArea>
    </div>
  );
}

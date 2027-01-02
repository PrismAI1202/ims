import { CrumbTail } from "@/components/breadcrumbs";
import { requireView } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { workOfQuality } from "@/server/services/work-counts";
import { pendingCounts, QUEUES, qcReports } from "@/server/services/quality";
import { checkHref, qualityHref, qualityTabs, QUALITY_TAB_LABEL, QUALITY_TABS, readTab, returnTo, TAB_STAGE, type CheckTab } from "@/lib/quality-tabs";
import { matches } from "@/lib/url";
import { Flash } from "@/components/flash";
import { SearchBar } from "@/components/search-bar";
import { RailFrame, RailTabs } from "@/components/rail-frame";
import { PageHeader, ScrollArea } from "@/components/ui";
import { QcQueueTable, QcReportTable } from "@/components/qc-tables";
import { QueueList } from "@/components/qc/queue-list";
import { waitingOf } from "@/lib/staging";
import { CheckDetail } from "./check";
import { ReportDetail } from "./report";
import { PdirTab } from "./tabs/pdir";
import { pdirWaiting } from "@/server/services/pdir";

export const instant = false;

/** Up to this many waiting, First QC and Final QC need no search box. */
const FEW = 6;

const ABOUT: Record<CheckTab, { from: string; ref: string; what: string }> = {
  inward: { from: "Supplier", ref: "GRN", what: "Bought material in staging. What passes stays there for the store to count, label and bin." },
  firstqc: { from: "Machine", ref: "Booking", what: "Moulded parts in staging, and rejects from the press. What passes goes to the WIP store." },
  finalqc: { from: "At", ref: "Booking", what: "Parts production has marked as assembled. A lot split into packs is one row and is checked once. What passes stays at assembly for the store to put away in WIP or move to FG." },
  pdi: { from: "Bin", ref: "Booking", what: "Packed lots in the FG store. Open a sample of the boxes, then pass or hold the whole lot. Boxes go on a truck only after their lot passes." },
};

/** The four checks, and the check of a load before it goes on the truck (PDIR, tabs/pdir.tsx). Each of the four is one table of what waits; a row opens the check in its place, and every decision is kept under QC log. */
export default async function Quality({ searchParams }: {
  searchParams: Promise<{ tab?: string; show?: string; q?: string; lot?: string; report?: string; check?: string; error?: string; ok?: string; from?: string }>;
}) {
  const user = await requireView("quality");
  const { tab, show, q, lot, report, check, error, ok, from: rawFrom } = await searchParams;
  // A check opened from Stores staging or Traceability goes back there (its back link, and the save).
  const from = returnTo(rawFrom);
  const allowed = qualityTabs(user.permissions);
  const asked = readTab(tab);
  // Every tab shows, with or without data. Someone who doesn't decide at a check sees what waits and its QC log, and nothing to press.
  const active = asked ?? allowed[0] ?? "inward";
  const mayCheck = active === "inward" ? can(user, "qc.inspect") : allowed.includes(active);
  const [pending, toLoad, work] = await Promise.all([pendingCounts(), pdirWaiting(), workOfQuality(user)]);
  const rail = QUALITY_TABS.map((t) => {
    const n = t === "pdir" ? toLoad : pending[TAB_STAGE[t]], badge = work[t], sends = t === "inward" && !can(user, "qc.inspect");
    return { key: t, label: t === "pdir" ? "Loading" : QUALITY_TAB_LABEL[t], title: QUALITY_TAB_LABEL[t], href: qualityHref(t), count: n, badge, note: badge > 0 && sends ? "Rejected, to send back" : n > 0 ? "Waiting to be checked" : "Nothing waiting", urgent: badge > 0 };
  });
  const log = show === "log";
  const head = (
    <>
      <CrumbTail items={[{ label: QUALITY_TAB_LABEL[active], href: qualityHref(active), tab: true }, ...(active === "pdir" ? (check ? [{ label: "Check a load" }] : []) : show === "log" ? [{ label: "QC log", href: `${qualityHref(active)}&show=log` }, ...(report ? [{ label: "Report" }] : [])] : lot ? [{ label: "Check a lot" }] : [])]} />
      <PageHeader title={QUALITY_TAB_LABEL[active]} subtitle={active === "pdir" ? undefined : log ? "Every decision made at this check in the last 90 days." : ABOUT[active].what} />
      <Flash error={error} ok={ok} />
    </>
  );
  const look = !mayCheck && (
    <p className="rounded-lg bg-info-bg px-3 py-2 text-sm text-info-ink">QA decides at this check. You can look, but not change anything.{active === "inward" && can(user, "rtv.manage") && " Rejected lots are yours to send back to the supplier: open one to do it."}</p>
  );
  if (active === "pdir") return <RailFrame name="Quality" items={rail} open={active}>{head}{look}<PdirTab check={mayCheck ? check : undefined} mayCheck={mayCheck} /></RailFrame>;
  const stage = TAB_STAGE[active], href = qualityHref(active);

  // First QC and Final QC: what waits is a list on the left, with the one waiting longest already open beside it.
  const toCheck = async (tab: "firstqc" | "finalqc") => {
    const rows = (await QUEUES[TAB_STAGE[tab]]()).sort((a, b) => a.since.getTime() - b.since.getTime()), now = new Date();
    const shown = rows.filter((r) => matches(q, r.lotNumber ?? "", r.code, r.name, r.from, r.ref ?? "")), open = lot ?? shown[0]?.key ?? null;
    const keep = q ? `&q=${encodeURIComponent(q)}` : "";
    const detail = open ? <CheckDetail tab={tab} id={open} user={user} mayCheck={mayCheck} back={from ?? href} />
      : <p className="rounded-xl border border-line bg-surface p-6 text-center text-[15px] text-ink-2">{q ? "Nothing that waits here matches." : "Nothing is waiting here."}</p>;
    // Opened from Stores staging or Traceability: that one check, no list.
    if (from || (rows.length === 0 && !q)) return detail;
    return (
      <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start 2xl:grid-cols-[21rem_minmax(0,1fr)]">
        <QueueList open={open} total={rows.length} items={shown.map((r) => {
          const w = waitingOf(r.since, now), press = r.kind === "press";
          return { key: r.key, href: `${checkHref(tab, r.key)}${keep}`, code: r.code, name: press ? r.code : r.name, qty: r.qty, waiting: w.label, late: w.late, press, hold: r.status === "On hold" };
        })}>
          {/* The list is narrow: Enter searches there, without the button. */}
          {(rows.length > FEW || q) && <div className="lg:[&_form]:flex-wrap lg:[&_form>button]:hidden"><SearchBar q={q} keep={{ tab }} clearHref={href} placeholder="Search lot or part" scan={{ param: "lot", title: "Scan a lot tag", hint: "Opens that lot's check.", inside: true }} /></div>}
        </QueueList>
        <div className="min-w-0">{detail}</div>
      </div>
    );
  };

  const list = async () => {
    if (log && report) return <ReportDetail stage={stage} id={report} back={`${href}&show=log`} canReturn={can(user, "rtv.manage")} canEdit={mayCheck} />;
    if (!log && (active === "firstqc" || active === "finalqc")) return toCheck(active);
    if (!log && lot) return <CheckDetail tab={active} id={lot} user={user} mayCheck={mayCheck} back={from ?? href} />;
    const hit = (r: { code: string; name: string; lotNumber: string | null }, more: (string | null)[]) => matches(q, r.lotNumber ?? "", r.code, r.name, ...more.map((m) => m ?? ""));
    const logHref = `${href}&show=log`;
    const rows = log ? [] : (await QUEUES[stage]()).filter((r) => hit(r, [r.from, r.ref]));
    const reports = log ? (await qcReports(stage)).filter((r) => hit(r, [r.reportNumber, r.remarks])) : [];
    return (
      <div className="space-y-3">
        <SearchBar q={q} keep={{ tab: active, show: log ? "log" : undefined }} clearHref={log ? logHref : href} placeholder={log ? "Search report, lot or item" : "Search lot, item, supplier or booking"}
          scan={log ? undefined : { param: "lot", title: "Scan a lot tag", hint: "Opens that lot's check." }} />
        <ScrollArea label={log ? "QC reports" : "Waiting for this check"}>{log ? <QcReportTable rows={reports} base={logHref} />
          : <QcQueueTable key={active} rows={rows} base={href} fromLabel={ABOUT[active].from} refLabel={ABOUT[active].ref} now={new Date()} />}</ScrollArea>
      </div>
    );
  };

  return (
    <RailFrame name="Quality" items={rail} open={active}>
      {head}
      <RailTabs label={QUALITY_TAB_LABEL[active]} tabs={[{ key: "check", href, label: "To check", active: !log, n: work[active] }, { key: "log", href: `${href}&show=log`, label: "QC log", active: log }]} />
      {!lot && !report && look}
      {await list()}
    </RailFrame>
  );
}

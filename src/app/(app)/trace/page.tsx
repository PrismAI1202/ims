import { Suspense } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Explain } from "@/components/info-tip";
import { CoaRef } from "@/components/coa-ref";
import { DetailView } from "@/components/detail-view";
import { Flash } from "@/components/flash";
import { ExportPdf, Fold, HoldButton, PartPicker } from "@/components/trace-parts";
import { Kpis } from "@/components/trace-kpis";
import { RecallList } from "@/components/trace-recall";
import { TraceSearch } from "@/components/trace-search";
import { StageList, StageOrReport, StagePanels, StagePick } from "@/components/trace-stages";
import { FlowBar } from "@/components/trace/flow-bar";
import { MoreDetails } from "@/components/trace/more-details";
import { ReportFocus, ReportLink } from "@/components/trace/report-link";
import { actionButton } from "@/components/action-button";
import { TraceHeader } from "@/components/trace/trace-header";
import { TraceLoading } from "@/components/trace/trace-loading";
import { TraceStart } from "@/components/trace/trace-start";
import { Badge, DataTable } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { TONE_CLASS } from "@/components/ui/tones";
import { traceHref } from "@/lib/trace";
import { checkHref, qualityTabs } from "@/lib/quality-tabs";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { trace, type ChainView, type Fact, type FactQa, type ListView, type MaterialCard, type Note, type StageView, type TracedDelivery } from "@/server/services/trace-chain";
import type { RecallView } from "@/server/services/trace-recall";
import { ReportDetail } from "../quality/report";
import { holdAction } from "./actions";

export const instant = false;

type Params = { q?: string; lot?: string; part?: string; po?: string; view?: string; qa?: string; stage?: string; ok?: string; error?: string };
interface Who { hold: boolean; materials: boolean; opens: (href: string) => boolean; /** May decide at First QC. */ firstQc: boolean; /** QA's answer opened in its stage, on this screen. */ qaHref: (id: string) => string; /** This trace, on one stage: where a check opened from it comes back to. */ stageHref: (i: number) => string }

const linkCls = "font-semibold text-primary-ink hover:underline";
const KEY_FACTS = 4; // the ones shown large; the rest wait under More details

const qtyText = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** A code that can be traced next. */
function Code({ q, children, className }: { q?: string | null; children: React.ReactNode; className?: string }) {
  return q ? <Link href={traceHref(q)} className={cn("font-mono", linkCls, className)}>{children}</Link> : <span className={cn("font-mono font-semibold", className)}>{children}</span>;
}

function FactValue({ f, who }: { f: Fact; who: Who }) {
  if (f.qa) return <ReportLink id={f.qa.id} href={who.qaHref(f.qa.id)} className={linkCls}>{f.value}</ReportLink>;
  const href = f.q ? traceHref(f.q) : f.href && who.opens(f.href) ? f.href : null;
  return href ? <Link href={href} className={linkCls}>{f.value}</Link> : f.value;
}

/** Name above, value below. `large`: the key facts of a stage. */
const Facts = ({ large = false, children }: { large?: boolean; children: React.ReactNode }) => (
  <dl className={cn("grid gap-x-6 gap-y-4", large ? "grid-cols-1 min-[420px]:grid-cols-2" : "grid-cols-2 xl:grid-cols-4")}>{children}</dl>
);
const FactRow = ({ label, large = false, children }: { label: string; large?: boolean; children: React.ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-0.5"><dt className="text-sm text-ink-2">{label} <Explain word={label} /></dt><dd className={cn("min-h-6 [overflow-wrap:anywhere]", large ? "text-base font-semibold lg:text-[19px]" : "text-[15px] font-medium")}>{children}</dd></div>
);

function Material({ m, who }: { m: MaterialCard; who: Who }) {
  return (
    <li className="flex flex-col gap-3 border-t border-line py-4 print:break-inside-avoid">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Code q={m.code} className="text-[15px]">{m.code}</Code><span className="text-[15px] text-ink-2">{m.name}</span>
        {m.used && <span className="text-[15px] font-semibold">{m.used} used</span>}
        <span className="ml-auto"><Badge tone={m.qa.tone}>{m.qa.text}</Badge></span>
      </div>
      <Facts>
        <FactRow label="Lot"><Code q={m.lot}>{m.lot}</Code></FactRow>
        <FactRow label={m.sourceLabel}><Code q={m.sourceQ}>{m.source}</Code></FactRow>
        <FactRow label="Supplier">{m.supplier}</FactRow>
        <FactRow label="GRN">{m.receiptQ ? <Link href={traceHref(m.receiptQ)} className={linkCls}>{m.receipt}</Link> : m.receipt}</FactRow>
      </Facts>
      <MoreDetails>
        <Facts>
          <FactRow label="Bin"><span className="font-mono">{m.bins}</span></FactRow>
          {m.coa && <FactRow label="COA"><CoaRef value={m.coa} /></FactRow>}
          {m.details.map((f) => <FactRow key={f.label} label={f.label}>{f.q ? <Code q={f.q}>{f.value}</Code> : <FactValue f={f} who={who} />}</FactRow>)}
        </Facts>
      </MoreDetails>
      {m.regrind && (
        <MoreDetails show={`Show where this regrind came from (run ${m.regrind.run})`} hide="Hide where this regrind came from">
          <ol className="ml-2 flex flex-col gap-2 border-l-2 border-line pl-4 text-[15px]">
            {m.regrind.steps.map((s) => (
              <li key={s.name} className="relative flex flex-wrap gap-x-3 gap-y-0.5">
                <span aria-hidden className="absolute -left-[22px] top-1.5 size-2.5 rounded-full bg-ok print:[print-color-adjust:exact]" />
                <span className="min-w-40 font-semibold">{s.name}</span>
                <span className="text-ink-2">{s.text}{s.links.map((l, i) => <span key={l.code}>{i > 0 && " · "}{l.text} (<Code q={l.code}>{l.code}</Code>)</span>)}</span>
              </li>
            ))}
          </ol>
        </MoreDetails>
      )}
    </li>
  );
}

/** A warning, with the way to deal with it for whoever may. */
function Warning({ x, i, who }: { x: Note; i: number; who: Who }) {
  const act = x.action && x.action.tab === "firstqc" && who.firstQc ? x.action : null;
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[10px] px-3.5 py-3 text-[15px]", TONE_CLASS[x.tone])}>
      <p className="min-w-0 flex-[1_1_16rem]">{x.text}</p>
      {act && <Link href={`${act.href}&from=${encodeURIComponent(who.stageHref(i))}`} className={actionButton("text", "bg-surface print:hidden")}>{act.label}</Link>}
    </div>
  );
}

const DELIVERY_TONE = { Overdue: "danger", "At risk": "warn", "On time": "ok", "In production": "info", "Not planned": "warn", Delivered: "neutral" } as const satisfies Record<TracedDelivery["status"], string>;

/** Everything on the customer's PO: what is due when, what has left, and whether it is on time. */
function Deliveries({ rows }: { rows: TracedDelivery[] }) {
  return (
    <DataTable>
      <thead><tr><th>Part</th><th className="text-right!">Planned units</th><th className="text-right!">Delivered units</th><th>Due date</th><th>Status</th></tr></thead>
      <tbody>{rows.map((d) => (
        <tr key={d.id} className={cn(d.on && "bg-primary-soft")}>
          <td data-sort={d.code}><span className="flex flex-col"><span className="flex flex-wrap items-center gap-x-2"><Code q={d.code}>{d.code}</Code>{d.on && <span className="text-sm font-semibold text-primary-ink">This trace</span>}</span>{d.name !== d.code && <span className="text-sm text-ink-2">{d.name}</span>}</span></td>
          <td data-sort={d.qty} className="text-right font-mono">{qtyText(d.qty)}</td>
          <td data-sort={d.delivered} className="text-right font-mono">{qtyText(d.delivered)}</td>
          <td data-sort={d.due} className="whitespace-nowrap">{new Date(`${d.due}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })}</td>
          <td data-sort={d.status}><span className="flex flex-col items-end gap-0.5 md:items-start"><Badge tone={DELIVERY_TONE[d.status]}>{d.status}</Badge><span className="text-sm text-ink-2">{d.detail}</span></span></td>
        </tr>
      ))}</tbody>
    </DataTable>
  );
}

/** One stage in full. The list beside it opens one at a time (components/trace-stages.tsx); paper gets them all. */
function Stage({ s, i, who }: { s: StageView; i: number; who: Who }) {
  const more = s.facts.slice(KEY_FACTS);
  return (
    <article className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold lg:text-2xl"><span className="hidden print:inline">{i + 1}. </span>{s.name}<span className="hidden text-[15px] font-normal print:inline"> · {s.chip}{s.here && " · searched"}</span></h2>
        <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[15px] text-ink-2">
          <Code q={s.docQ} className={cn("[overflow-wrap:anywhere]", !s.docQ && "text-ink")}>{s.doc}</Code>
          {[s.who, s.when].filter(Boolean).length > 0 && <span>{[s.who, s.when].filter(Boolean).join(" · ")}</span>}
        </p>
      </div>
      {s.notes.map((x) => <Warning key={x.text} x={x} i={i} who={who} />)}
      {s.facts.length > 0 && <Facts large>{s.facts.slice(0, KEY_FACTS).map((f, k) => <FactRow key={`${f.label}${k}`} label={f.label} large><FactValue f={f} who={who} /></FactRow>)}</Facts>}
      {more.length > 0 && <MoreDetails><Facts>{more.map((f, k) => <FactRow key={`${f.label}${k}`} label={f.label}><FactValue f={f} who={who} /></FactRow>)}</Facts></MoreDetails>}
      {!!s.deliveries?.length && <Deliveries rows={s.deliveries} />}
      {!!s.binned?.length && (
        <div className="flex flex-col gap-1.5">
          <DataTable>
            <thead><tr><th>Part code</th><th>Bin</th><th className="text-right!">Put away</th><th className="text-right!">In the bin now</th></tr></thead>
            <tbody>{s.binned.map((x) => (
              <tr key={`${x.code}|${x.bin}`}>
                <td><span className="flex flex-col"><Code q={x.code}>{x.code}</Code><span className="text-sm text-ink-2">{x.name}</span></span></td>
                <td className="font-mono whitespace-nowrap">{x.bin}</td>
                <td data-sort={x.putIn} className="text-right font-mono">{qtyText(x.putIn)} {x.uom}</td>
                <td data-sort={x.now} className="text-right">{x.now > 0 ? <Badge tone="ok">{qtyText(x.now)} {x.uom}</Badge> : <span className="text-sm text-ink-3">None left</span>}</td>
              </tr>
            ))}</tbody>
          </DataTable>
          <p className="text-sm text-ink-2">Only the material lots of this trace. Material moved from one bin to another shows as put away in both.</p>
        </div>
      )}
      {!!s.issued?.length && (
        <div className="flex flex-col gap-1.5">
          <DataTable>
            <thead><tr><th>Item code</th><th className="text-right!">Issued</th><th className="text-right!">With production</th><th className="text-right!">To be returned</th></tr></thead>
            <tbody>{s.issued.map((x) => (
              <tr key={x.code}>
                <td><span className="flex flex-col"><Code q={x.code}>{x.code}</Code><span className="text-sm text-ink-2">{x.name}</span></span></td>
                <td data-sort={x.issued} className="text-right font-mono">{qtyText(x.issued)} {x.uom}</td>
                <td data-sort={x.withProduction ?? -1} className="text-right">{x.withProduction ? <span className="font-mono">{qtyText(x.withProduction)} {x.uom}</span> : <span className="text-sm text-ink-3">{x.withProduction === null ? "—" : "None"}</span>}</td>
                <td data-sort={x.toReturn ?? -1} className="text-right"><span className="inline-flex flex-wrap justify-end gap-1.5">
                  {!!x.toReturn && <Badge tone="warn">{qtyText(x.toReturn)} {x.uom} to return</Badge>}
                  {x.returned > 0 && <Badge tone="ok">{qtyText(x.returned)} {x.uom} returned to store</Badge>}
                  {!x.toReturn && !x.returned && <span className="text-sm text-ink-3">{x.toReturn === null ? "—" : "Nothing"}</span>}
                </span></td>
              </tr>
            ))}</tbody>
          </DataTable>
          <p className="text-sm text-ink-2">With production: needed for the job and not booked as used. To return: given beyond what the job needs and not back yet. Returned to store: already back in a bin.</p>
        </div>
      )}
      {s.materials.length > 0 && (
        <Fold defaultOpen show={`Show ${s.materials.length} material lot${s.materials.length === 1 ? "" : "s"}`} hide={`Hide ${s.materials.length} material lot${s.materials.length === 1 ? "" : "s"}`}>
          <ul>{s.materials.map((m) => <Material key={m.lot} m={m} who={who} />)}</ul>
        </Fold>
      )}
    </article>
  );
}

/** QA's answer in the stage's place, as in Stores staging: the report, or what the lot still waits for. The list of stages stays. */
function QaAnswer({ qa, back, who }: { qa: FactQa; back: string; who: Who }) {
  if (!qa.waits) return <ReportDetail stage={qa.stage} id={qa.id} back={back} backLabel="Back to the stage" canReturn={false} canEdit={false} />;
  return (
    <DetailView back={back} backLabel="Back to the stage" title={<>First QC · <span className="font-mono">{qa.id}</span></>} right={<Badge tone="warn">Waiting for QC</Badge>}>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="mr-auto text-[15px] text-ink-2">QA hasn&apos;t decided on this lot yet. Its report shows here once they have.</p>
        {who.firstQc && <Link href={`${checkHref("firstqc", qa.id)}&from=${encodeURIComponent(back)}`} className={actionButton("soft")}>Do the check in Quality</Link>}
      </div>
    </DetailView>
  );
}

const ChoiceLinks = ({ rows }: { rows: ChainView["lots"]["rows"] }) => (
  <div className="flex flex-wrap gap-2">{rows.map((l) => (
    <Link key={l.code} href={l.href} aria-current={l.on ? "true" : undefined}
      className={cn("inline-flex min-h-11 items-center gap-x-2 rounded-[10px] px-3.5 py-1.5 text-sm transition-colors duration-150 motion-reduce:transition-none", l.on ? "bg-primary text-on-primary" : "bg-surface hover:bg-primary-soft")}><span className="font-mono font-semibold [overflow-wrap:anywhere]">{l.code}</span>{l.state}</Link>
  ))}</div>
);

function Chain({ t, who, p }: { t: ChainView; who: Who; p: Params }) {
  const at = t.lots.rows.findIndex((l) => l.on), first = at >= 8 ? [t.lots.rows[at], ...t.lots.rows.slice(0, 7)] : t.lots.rows.slice(0, 8), rest = t.lots.rows.filter((l) => !first.includes(l));
  const steps = t.stages.map((s) => ({ name: s.name, doc: s.doc, state: s.state, alert: s.notes.some((x) => x.tone === "warn" || x.tone === "danger"), here: s.here }));
  // Only a report this trace lists can be opened; its stage is the one shown.
  const qaAt = p.qa ? t.stages.findIndex((s) => s.facts.some((f) => f.qa?.id === p.qa)) : -1, qa = t.stages[qaAt]?.facts.find((f) => f.qa?.id === p.qa)?.qa;
  const start = qa ? qaAt : Math.max(t.stages.findIndex((s) => s.here), 0);
  const held = t.held && `On QA hold${t.held.at ? ` since ${t.held.at}` : ""}${t.held.by ? `, by ${t.held.by}` : ""}${t.held.reason ? `: ${t.held.reason}` : ""}. It can't be dispatched until QA releases it at PDI.`;
  return (
    <StagePick key={`${t.code}|${t.lots.rows[at]?.code ?? ""}|${t.parts.find((x) => x.on)?.code ?? ""}`} start={start}>
      <TraceHeader code={t.code} status={t.sub} bad={!!t.held} line={[t.type, t.line].filter(Boolean).join(" · ")} alert={held} actions={<>
        {t.hold && who.hold && (
          <HoldButton key={p.ok ?? ""} action={holdAction} label="Put on hold" title={`Put ${t.hold.lot} on hold?`} fields={{ code: t.code, lot: t.hold.lot, pick: p.lot ?? "", po: p.po ?? "", part: p.part ?? "" }}>
            {t.hold.left.toLocaleString("en-IN")} parts of this run are still here. None of them can be dispatched until QA releases them at PDI. What has already been shipped isn&apos;t affected.
          </HoldButton>
        )}
        {t.recall && <Link href={t.recall} className={actionButton("soft")}>Check recall</Link>}
        <ExportPdf name={`Trace ${t.code}`} />
      </>} />
      <FlowBar parts={t.flow} />
      {(t.parts.length > 0 || t.lots.rows.length > 1) && (
        <div className="flex flex-col gap-2.5 print:hidden">
          {t.parts.length > 0 && <div className="flex flex-wrap items-center gap-3 text-sm text-ink-2"><span>{t.parts.length} parts on this PO. Showing</span><PartPicker key={t.parts.find((x) => x.on)?.code} parts={t.parts} /></div>}
          {t.lots.rows.length > 1 && <>
            <p className="text-sm text-ink-2">{t.lots.label}. Pick one to see its path.{t.lots.more > 0 && ` The latest ${t.lots.rows.length} of ${(t.lots.rows.length + t.lots.more).toLocaleString("en-IN")} are listed; the recall check has them all.`}</p>
            <ChoiceLinks rows={first} />
            {rest.length > 0 && <Fold show={`Show ${rest.length} more`} hide="Show fewer"><ChoiceLinks rows={rest} /></Fold>}
          </>}
        </div>
      )}
      {/* On a laptop the list and the details share what is left of the screen, and each scrolls inside itself
          (`relative`, or their hidden words for screen readers would stretch the page). */}
      <div className="grid min-w-0 gap-4 lg:min-h-64 lg:flex-[1_0_0px] lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-5 print:block print:flex-none">
        <StageList stages={steps} status={t.status} />
        <StagePanels names={t.stages.map((s) => s.name)}>{t.stages.map((s, i) => qa && i === qaAt
          ? <StageOrReport key={s.name} report={<ReportFocus id={qa.id}><QaAnswer qa={qa} back={who.stageHref(qaAt)} who={who} /></ReportFocus>} stage={<Stage s={s} i={i} who={who} />} />
          : <Stage key={s.name} s={s} i={i} who={who} />)}</StagePanels>
      </div>
    </StagePick>
  );
}

function Recall({ t, who, p }: { t: RecallView; who: Who; p: Params }) {
  const materials = who.materials ? t.hold.materials : 0, all = t.hold.products + materials;
  return (
    <>
      <TraceHeader code={t.code} status="Recall check" line={[t.type, t.line].filter(Boolean).join(" · ")}
        alert={t.heldAlready > 0 ? `${t.heldAlready.toLocaleString("en-IN")} product lot${t.heldAlready === 1 ? " is" : "s are"} on QA hold.` : null}
        actions={<>
          {all > 0 && who.hold && (
            <HoldButton key={p.ok ?? ""} action={holdAction} label="Hold everything not shipped" title="Hold everything not shipped?" fields={{ code: t.code, view: p.view ?? "" }}
              options={t.hold.viaRegrind > 0 ? [{ name: "regrind", label: `Also its ${t.regrind?.what ?? "regrind"}, and what was made with ${t.regrind?.lots === 1 ? "it" : "them"} (${t.hold.viaRegrind.toLocaleString("en-IN")} lots)` }] : undefined}>
              {t.hold.products > 0 && <>{t.hold.products.toLocaleString("en-IN")} product lot{t.hold.products === 1 ? "" : "s"} can&apos;t be dispatched until QA releases each one at PDI. </>}
              {materials > 0 && <>{materials.toLocaleString("en-IN")} material lot{materials === 1 ? "" : "s"} can&apos;t be issued until each passes IQC again. </>}
              There is no single button to undo this.
            </HoldButton>
          )}
          <ExportPdf name={`Recall ${t.code}`} />
        </>} />
      <RecallList key={t.code} sources={t.sources} products={t.products} lots={t.lots}>
        {t.warnings.map((w) => <p key={w} className={cn("rounded-[10px] px-3.5 py-3 text-[15px]", TONE_CLASS.warn)}>{w}</p>)}
        {t.regrind && <p className="text-sm text-ink-2">{t.regrind.lots.toLocaleString("en-IN")} lot{t.regrind.lots === 1 ? "" : "s"} of {t.regrind.what} came from it, {t.regrind.left} still here. Parts made with {t.regrind.lots === 1 ? "it" : "them"} are listed too.</p>}
      </RecallList>
    </>
  );
}

/** One line of an item's lists: the whole row opens it. A row that leads nowhere has no arrow. */
function ListRow({ r, href }: { r: ListView["groups"][number]["rows"][number]; href: string | null }) {
  const inner = <>
    <span className={cn("min-w-44 font-mono text-[15px] font-semibold [overflow-wrap:anywhere]", href && "text-primary-ink")}>{r.code}</span>
    <span className="min-w-0 flex-[1_1_260px] text-[15px] text-ink-2">{r.text}</span>
    <Badge tone={r.tone}>{r.chip}</Badge>
    {href && <ChevronRight size={18} aria-hidden className="flex-none text-ink-3 print:hidden" />}
  </>;
  const cls = "flex min-h-11 flex-wrap items-center gap-x-3.5 gap-y-1 rounded-md px-2 py-2.5";
  return href ? <Link href={href} className={cn(cls, "transition-colors duration-150 hover:bg-primary-soft motion-reduce:transition-none")}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

function Many({ t, who }: { t: ListView; who: Who }) {
  return (
    <>
      <TraceHeader code={t.code} status={t.type} line={`${t.line} · pick a code to open it`} />
      <Kpis rows={t.kpis} />
      <div role="region" aria-label="Related codes" className="flex flex-col gap-8 rounded-[10px] bg-surface p-4 *:flex-none lg:relative lg:min-h-64 lg:flex-[1_0_0px] lg:overflow-y-auto lg:overscroll-contain lg:p-6 print:flex-none print:overflow-visible print:p-0">
        {t.groups.map((g) => (
          <section key={g.title} className="flex flex-col gap-1.5">
            <h2 className="px-2 text-base font-semibold lg:text-[19px]">{g.title}</h2>
            {g.rows.length === 0 && <p className="px-2 py-2.5 text-[15px] text-ink-2">{g.empty}</p>}
            <ul>{g.rows.map((r, i) => <li key={`${r.code}${i}`} className="border-t border-line first:border-t-0"><ListRow r={r} href={r.href && who.opens(r.href) ? r.href : null} /></li>)}</ul>
          </section>
        ))}
      </div>
    </>
  );
}

const Search = ({ q }: { q: string }) => <TraceSearch key={q} initial={q} label="Code to trace" scanTitle="Scan a label" scanHint="A box label, a lot tag, a GRN or a supplier's heat number." scanLabel="Scan a label" />;

async function Result({ p, q, who }: { p: Params; q: string; who: Who }) {
  const t = await trace(q, { lot: p.lot, part: p.part, po: p.po, recall: p.view === "recall" });
  if (t.kind === "NONE") return <TraceStart missed={t.query} />;
  return (
    <div className="flex flex-col gap-5 lg:flex-auto lg:gap-4">
      {t.kind === "CHAIN" ? <Chain t={t} who={who} p={p} /> : t.kind === "RECALL" ? <Recall t={t} who={who} p={p} /> : <Many t={t} who={who} />}
    </div>
  );
}

export default async function TracePage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireView("trace");
  const p = await searchParams, q = p.q?.trim() ?? "", pick = { lot: p.lot, part: p.part, po: p.po, view: p.view };
  const who: Who = {
    hold: can(user, "pdi.release"), materials: can(user, "qc.inspect"),
    firstQc: canView(user, "quality") && qualityTabs(user.permissions).includes("firstqc"),
    qaHref: (id) => traceHref(q, { ...pick, qa: id }), stageHref: (i) => traceHref(q, { ...pick, stage: String(i) }),
    opens: (href) => (href.startsWith("/bom") ? canView(user, "bom") : href.startsWith("/issue-desk") ? canView(user, "requests") : true),
  };
  return (
    // A code that finds nothing brings the large search and the cards back (TraceStart), so the small one gives way.
    // On a laptop an answer is one screen tall, and grows past it only when the screen is too short for its smallest size.
    <div className={cn("flex flex-col gap-5 has-data-missed:[&>form]:hidden", q ? "lg:h-[calc(100dvh-11.5rem)] lg:min-h-fit lg:gap-4 xl:h-[calc(100dvh-9.5rem)] print:h-auto!" : "lg:gap-6")}>
      <Flash ok={p.ok} error={p.error} />
      {q ? <>
        <Search q={q} />
        {/* A new search shows the grey shapes; opening a report or saving a hold keeps the page up. */}
        <Suspense key={[q, p.lot, p.part, p.po, p.view].join("|")} fallback={<TraceLoading />}><Result p={p} q={q} who={who} /></Suspense>
      </> : <TraceStart />}
    </div>
  );
}

import Link from "next/link";
import { Check, Search } from "lucide-react";
import { CoaRef } from "@/components/coa-ref";
import { Flash } from "@/components/flash";
import { ExportPdf, Fold, HoldButton, PartPicker } from "@/components/trace-parts";
import { TraceSearch } from "@/components/trace-search";
import { Badge, Card, PageHeader } from "@/components/ui";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { TONE_CLASS } from "@/components/ui/tones";
import { traceHref, type StageState } from "@/lib/trace";
import { requireView } from "@/server/auth/guard";
import { can, canView } from "@/server/auth/permissions";
import { trace, type ChainView, type Fact, type ListView, type MaterialCard, type StageView } from "@/server/services/trace-chain";
import { exampleCodes } from "@/server/services/trace-find";
import type { RecallView, Tone } from "@/server/services/trace-recall";
import { holdAction } from "./actions";

export const instant = false;

type Params = { q?: string; lot?: string; part?: string; po?: string; view?: string; all?: string; ok?: string; error?: string };
interface Who { hold: boolean; materials: boolean; opens: (href: string) => boolean }

const linkCls = "font-semibold text-primary-ink hover:underline";
const CHIP: Record<StageState, Tone> = { done: "ok", active: "info", next: "warn", todo: "neutral", gap: "neutral" };

/** A code that can be traced next. */
function Code({ q, children, className }: { q?: string | null; children: React.ReactNode; className?: string }) {
  return q ? <Link href={traceHref(q)} className={cn("font-mono", linkCls, className)}>{children}</Link> : <span className={cn("font-mono font-semibold", className)}>{children}</span>;
}

function FactValue({ f, who }: { f: Fact; who: Who }) {
  const href = f.q ? traceHref(f.q) : f.href && who.opens(f.href) ? f.href : null;
  return <span className="text-sm font-medium [overflow-wrap:anywhere]">{href ? <Link href={href} className={linkCls}>{f.value}</Link> : f.value}</span>;
}

function Kpis({ rows }: { rows: { label: string; value: string; sub: string }[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-2.5 md:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
      {rows.map((k) => (
        <div key={k.label} className="flex min-w-0 flex-col gap-0.5 rounded-[10px] border border-line px-3.5 py-3">
          <span className="text-xs font-medium text-ink-3">{k.label}</span>
          <span className="font-mono text-xl font-semibold [overflow-wrap:anywhere]">{k.value}</span>
          <span className="text-xs text-ink-3">{k.sub}</span>
        </div>
      ))}
    </div>
  );
}

function Material({ m, who }: { m: MaterialCard; who: Who }) {
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface-sunken/50 px-3.5 py-3">
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
        <Code q={m.code}>{m.code}</Code><span className="text-sm text-ink-2">{m.name}</span>
        {m.used && <span className="font-mono text-sm">used {m.used}</span>}
        <span className="ml-auto"><Badge tone={m.qa.tone}>{m.qa.text}</Badge></span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-2">
        <span>Lot <Code q={m.lot}>{m.lot}</Code></span>
        <span>{m.sourceLabel} <Code q={m.sourceQ}>{m.source}</Code></span>
        <span>{m.supplier}</span>
        <span>{m.receiptQ ? <Link href={traceHref(m.receiptQ)} className={linkCls}>{m.receipt}</Link> : m.receipt}</span>
        <span>Bin <span className="font-mono">{m.bins}</span></span>
        {m.coa && <span>COA <CoaRef value={m.coa} /></span>}
        {m.details.map((f) => <span key={f.label}>{f.label} {f.q ? <Code q={f.q}>{f.value}</Code> : <FactValue f={f} who={who} />}</span>)}
      </div>
      {m.regrind && (
        <Fold dashed show={`↺ Show where this regrind came from (run ${m.regrind.run})`} hide="↺ Hide where this regrind came from">
          <ol className="ml-2 flex flex-col gap-2 border-l-2 border-dashed border-border-strong pl-4 text-[13px]">
            {m.regrind.steps.map((s) => (
              <li key={s.name} className="relative flex flex-wrap gap-x-3 gap-y-0.5">
                <span aria-hidden className="absolute -left-[22px] top-1 size-2.5 rounded-full bg-ok" />
                <span className="min-w-40 font-semibold">{s.name}</span>
                <span className="text-ink-2">{s.text}{s.links.map((l, i) => <span key={l.code}>{i > 0 && " · "}{l.text} (<Code q={l.code}>{l.code}</Code>)</span>)}</span>
              </li>
            ))}
          </ol>
        </Fold>
      )}
    </div>
  );
}

function Stage({ s, i, last, next, who }: { s: StageView; i: number; last: boolean; next?: StageState; who: Who }) {
  const solid = s.state === "done" && (next === "done" || next === "active");
  return (
    <li id={`stage-${i + 1}`} className="flex scroll-mt-20 gap-3 md:gap-4">
      <div className="flex w-8 flex-none flex-col items-center md:w-9">
        <span className={cn("mt-4 flex size-8 flex-none items-center justify-center rounded-full text-[13px] font-semibold", s.here && "ring-4 ring-primary/25",
          s.state === "done" ? "bg-ok text-white" : s.state === "active" ? "border-[3px] border-primary bg-surface text-primary-ink" : "border-2 border-dashed border-border-strong bg-canvas text-ink-3")}>
          {s.state === "done" ? <Check size={16} strokeWidth={3} aria-hidden /> : i + 1}
        </span>
        {!last && <span aria-hidden className={cn("min-h-4 w-0 flex-1 border-l-[3px]", solid ? "border-ok" : "border-dashed border-line")} />}
      </div>
      <article className={cn("mb-3.5 flex min-w-0 flex-1 flex-col gap-3 rounded-xl px-4 py-4 print:break-inside-avoid",
        s.here ? "border-2 border-primary bg-surface" : s.state === "done" ? "border border-line bg-surface" : s.state === "active" ? "border border-primary/50 bg-surface" : "border border-dashed border-border-strong/60 bg-surface-sunken/40")}>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold tracking-[0.04em] text-ink-3">STAGE {i + 1}</span>
          <h3 className="text-[17px] font-semibold">{s.name}</h3>
          <Badge tone={CHIP[s.state]}>{s.chip}</Badge>
          {s.here && <span className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-xs font-semibold text-on-primary"><Search size={12} strokeWidth={3} aria-hidden />You searched here</span>}
          {s.when && <span className="ml-auto text-[13px] text-ink-3">{s.when}</span>}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
          <Code q={s.docQ} className="text-[15px] [overflow-wrap:anywhere]">{s.doc}</Code>{s.who && <span className="text-ink-3">{s.who}</span>}
        </div>
        {s.facts.length > 0 && (
          <div className="grid grid-cols-2 gap-x-5 gap-y-2.5 md:grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
            {s.facts.map((f, k) => <div key={`${f.label}${k}`} className="flex min-w-0 flex-col gap-0.5"><span className="text-xs text-ink-3">{f.label}</span><FactValue f={f} who={who} /></div>)}
          </div>
        )}
        {s.notes.map((x) => <p key={x.text} className={cn("rounded-md px-3 py-2.5 text-sm", TONE_CLASS[x.tone])}>{x.text}</p>)}
        {s.materials.length > 0 && (
          <Fold defaultOpen show={`Show ${s.materials.length} material lot${s.materials.length === 1 ? "" : "s"}`} hide={`Hide ${s.materials.length} material lot${s.materials.length === 1 ? "" : "s"}`}>
            <div className="flex flex-col gap-2">{s.materials.map((m) => <Material key={m.lot} m={m} who={who} />)}</div>
          </Fold>
        )}
      </article>
    </li>
  );
}

const ChoiceLinks = ({ rows }: { rows: ChainView["lots"]["rows"] }) => (
  <div className="flex flex-wrap gap-2">{rows.map((l) => (
    <Link key={l.code} href={l.href} aria-current={l.on ? "true" : undefined}
      className={cn("inline-flex min-h-9 items-center rounded-md border px-3", l.on ? "border-ink bg-ink text-surface" : "border-line bg-surface hover:bg-surface-sunken")}><span className="font-mono">{l.code}</span>&nbsp;· {l.state}</Link>
  ))}</div>
);

function Chain({ t, who, p }: { t: ChainView; who: Who; p: Params }) {
  const at = t.lots.rows.findIndex((l) => l.on), first = at >= 8 ? [t.lots.rows[at], ...t.lots.rows.slice(0, 7)] : t.lots.rows.slice(0, 8), rest = t.lots.rows.filter((l) => !first.includes(l));
  return (
    <>
      <Card className="flex flex-col gap-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[13px] text-ink-3">You searched <b className="font-semibold text-primary-ink">{t.type}</b></span>
            <h2 className="font-mono text-[22px] font-semibold [overflow-wrap:anywhere]">{t.code}</h2>
            <span className="text-sm text-ink-2">{t.line}</span>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            {t.recall && <Link href={t.recall} className={buttonClass({ variant: "secondary" })}>Recall check</Link>}
            <ExportPdf name={`Trace ${t.code}`}>Export trace PDF</ExportPdf>
            {t.hold && who.hold && (
              <HoldButton key={p.ok ?? ""} action={holdAction} label="Put on QA hold" title={`Put ${t.hold.lot} on hold?`} fields={{ code: t.code, lot: t.hold.lot, pick: p.lot ?? "", po: p.po ?? "", part: p.part ?? "" }}>
                {t.hold.left.toLocaleString("en-IN")} parts of this run are still here. None of them can be dispatched until QA releases them at PDI. What has already been shipped isn&apos;t affected.
              </HoldButton>
            )}
          </div>
        </div>

        {t.parts.length > 0 && <div className="flex flex-wrap items-center gap-3 text-sm print:hidden"><span className="text-ink-3">{t.parts.length} parts on this PO. Showing</span><PartPicker key={t.parts.find((x) => x.on)?.code} parts={t.parts} /></div>}

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap justify-between gap-2 text-sm"><b className="font-semibold">{t.status}</b><span className={t.held ? "font-semibold text-danger-ink" : "text-ink-3"}>{t.sub}</span></div>
          <ol className="grid grid-cols-12 gap-1" aria-label="Stages">
            {t.stages.map((s, i) => (
              <li key={s.name} className="min-w-0">
                <a href={`#stage-${i + 1}`} title={`${s.name}: ${s.chip}`} className="block">
                  <span className={cn("block h-2.5 rounded-[3px] print:[print-color-adjust:exact]", s.state === "done" ? "bg-ok" : s.state === "active" ? "bg-primary" : "bg-line", s.here && "outline-2 outline-offset-2 outline-primary")} />
                  <span className={cn("mt-1.5 hidden truncate text-center text-[11px] md:block", s.here ? "font-bold text-primary-ink" : s.state === "done" ? "text-ink-2" : "text-ink-3")}>{s.short}</span>
                  <span className="sr-only">{s.name}, {s.chip}</span>
                </a>
              </li>
            ))}
          </ol>
        </div>

        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-line bg-line sm:grid-cols-3 lg:grid-cols-6">
          {t.qty.map((k) => (
            <div key={k.label} className={cn("flex flex-col gap-0.5 px-3.5 py-3", k.tone === "pending" ? "bg-surface-sunken text-ink-3" : "bg-surface")}>
              <span className="text-xs font-medium text-ink-3">{k.label}</span><span className="font-mono text-xl font-semibold">{k.value}</span>
              <span className={cn("min-h-4 text-xs", k.tone === "bad" ? "font-semibold text-danger-ink" : "text-ink-3")}>{k.sub}</span>
            </div>
          ))}
        </div>

        {t.lots.rows.length > 0 && (
          <div className="flex flex-col gap-2 text-[13px] print:hidden">
            <span className="text-ink-3">{t.lots.label}. Pick one to see its path.{t.lots.more > 0 && ` The latest ${t.lots.rows.length} of ${(t.lots.rows.length + t.lots.more).toLocaleString("en-IN")} are listed; the recall check has them all.`}</span>
            <ChoiceLinks rows={first} />
            {rest.length > 0 && <Fold show={`Show ${rest.length} more`} hide="Show fewer"><ChoiceLinks rows={rest} /></Fold>}
          </div>
        )}
      </Card>
      <ol aria-label="Process stages" className="flex flex-col">{t.stages.map((s, i) => <Stage key={s.name} s={s} i={i} last={i === t.stages.length - 1} next={t.stages[i + 1]?.state} who={who} />)}</ol>
    </>
  );
}

function Recall({ t, who, p }: { t: RecallView; who: Who; p: Params }) {
  const materials = who.materials ? t.hold.materials : 0, all = t.hold.products + materials;
  return (
    <Card className="flex flex-col gap-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[13px] text-ink-3">You searched <b className="font-semibold text-primary-ink">{t.type}</b> · recall check, forward trace</span>
          <h2 className="font-mono text-[22px] font-semibold [overflow-wrap:anywhere]">{t.code}</h2>
          <span className="text-sm text-ink-2">{t.line}</span>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <ExportPdf name={`Recall ${t.code}`}>Export recall report</ExportPdf>
          {all > 0 && who.hold && (
            <HoldButton key={p.ok ?? ""} action={holdAction} solid label="Hold everything not shipped" title="Hold everything not shipped?" fields={{ code: t.code, view: p.view ?? "" }}
              options={t.hold.viaRegrind > 0 ? [{ name: "regrind", label: `Also its regrind, and parts made with that regrind (${t.hold.viaRegrind.toLocaleString("en-IN")} lots)` }] : undefined}>
              {t.hold.products > 0 && <>{t.hold.products.toLocaleString("en-IN")} product lot{t.hold.products === 1 ? "" : "s"} can&apos;t be dispatched until QA releases each one at PDI. </>}
              {materials > 0 && <>{materials.toLocaleString("en-IN")} material lot{materials === 1 ? "" : "s"} can&apos;t be issued until each passes IQC again. </>}
              There is no single button to undo this.
            </HoldButton>
          )}
        </div>
      </div>
      <Kpis rows={t.kpis} />
      {t.heldAlready > 0 && <p className={cn("rounded-[10px] px-3.5 py-3 text-sm font-medium", TONE_CLASS.danger)}>{t.heldAlready.toLocaleString("en-IN")} product lot{t.heldAlready === 1 ? " is" : "s are"} on QA hold.</p>}
      {t.warnings.map((w) => <p key={w} className={cn("rounded-[10px] px-3.5 py-3 text-sm", TONE_CLASS.warn)}>{w}</p>)}
      <ul className="flex flex-col">
        {t.rows.map((r, i) => (
          <li key={`${r.code}${i}`} style={{ "--in": r.depth } as React.CSSProperties}
            className={cn("flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-line py-2.5 pr-2 pl-[calc(8px+var(--in)*14px)] md:pl-[calc(8px+var(--in)*32px)] print:break-inside-avoid", r.me && "rounded-md bg-primary-soft")}>
            <span className={cn("min-w-16 rounded-md px-2 py-0.5 text-center text-xs font-semibold", TONE_CLASS[r.kind === "FG lot" ? "info" : "neutral"])}>{r.kind}</span>
            <span className="font-mono text-sm font-semibold">{r.code}</span>
            <span className="min-w-0 flex-[1_1_260px] text-sm text-ink-2">{r.text}</span>
            <Badge tone={r.tone}>{r.chip}</Badge>
            {r.open && !r.me ? <Link href={traceHref(r.code)} className={cn(buttonClass({ variant: "secondary", size: "sm" }), "print:hidden")}>Open trace</Link> : null}
          </li>
        ))}
      </ul>
      {t.shownRuns < t.runs && (
        <p className="text-sm text-ink-3">The latest {t.shownRuns.toLocaleString("en-IN")} of {t.runs.toLocaleString("en-IN")} runs are listed. The counts above and the hold cover all of them.{" "}
          {!p.all && <Link href={traceHref(t.code, { view: p.view, all: "1" })} className={cn(linkCls, "print:hidden")}>List {t.runs > 1000 ? "the latest 1,000" : "all"}</Link>}</p>
      )}
    </Card>
  );
}

function Many({ t, who }: { t: ListView; who: Who }) {
  return (
    <Card className="flex flex-col gap-5 md:p-5">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[13px] text-ink-3">You searched <b className="font-semibold text-primary-ink">{t.type}</b> · this code appears in many places, pick one to open it</span>
        <h2 className="font-mono text-[22px] font-semibold [overflow-wrap:anywhere]">{t.code}</h2>
        <span className="text-sm text-ink-2">{t.line}</span>
      </div>
      <Kpis rows={t.kpis} />
      {t.groups.map((g) => (
        <section key={g.title} className="flex flex-col">
          <h3 className="mb-1.5 text-[15px] font-semibold">{g.title}</h3>
          {g.rows.length === 0 && <p className="border-t border-line py-2.5 text-sm text-ink-3">{g.empty}</p>}
          <ul>{g.rows.map((r, i) => (
            <li key={`${r.code}${i}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-line py-2.5">
              <span className="min-w-44 font-mono text-sm font-semibold">{r.code}</span>
              <span className="min-w-0 flex-[1_1_260px] text-sm text-ink-2">{r.text}</span>
              <Badge tone={r.tone}>{r.chip}</Badge>
              {r.href && who.opens(r.href) && <Link href={r.href} className={buttonClass({ variant: "secondary", size: "sm" })}>Open</Link>}
            </li>
          ))}</ul>
        </section>
      ))}
    </Card>
  );
}

export default async function TracePage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireView("trace");
  const p = await searchParams, q = p.q?.trim() ?? "";
  const [t, examples] = await Promise.all([
    q ? trace(q, { lot: p.lot, part: p.part, po: p.po, all: p.all === "1", recall: p.view === "recall" }) : null,
    exampleCodes(),
  ]);
  const who: Who = {
    hold: can(user, "pdi.release"), materials: can(user, "qc.inspect"),
    opens: (href) => (href.startsWith("/quality") ? canView(user, "quality") : href.startsWith("/bom") ? canView(user, "bom") : href.startsWith("/issue-desk") ? canView(user, "requests") : true),
  };
  const on = t && t.kind !== "NONE" ? t.code : null;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow="TRACE & REPORTS" title="Traceability" subtitle="One sequence from the customer's PO to the proof of delivery. Search any code from any stage." />
      <Flash ok={p.ok} error={p.error} />
      <TraceSearch key={q} initial={q} label="Code to trace" scanTitle="Scan a label" scanHint="A box label, a lot tag, a GRN or a supplier's heat number." scanLabel="Scan a label" />
      {examples.length > 0 && (
        <div className="flex flex-col gap-2 print:hidden">
          <span className="text-[13px] text-ink-3">Search covers every code in the plant. Examples, one per type:</span>
          <div className="flex flex-wrap gap-2">{examples.map((e) => (
            <Link key={e.type} href={traceHref(e.code)} aria-current={e.code === on ? "true" : undefined}
              className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px]", e.code === on ? "border-primary bg-primary-soft" : "border-line bg-surface hover:bg-surface-sunken")}>
              <span className="text-ink-3">{e.type}</span><span className="font-mono">{e.code}</span></Link>
          ))}</div>
        </div>
      )}
      {t?.kind === "NONE" && <Card><p className="text-[15px]">Nothing found for <b className="font-mono font-semibold">{t.query}</b>. Check the code, or type part of it and pick from the list.</p></Card>}
      {t?.kind === "CHAIN" && <Chain t={t} who={who} p={p} />}
      {t?.kind === "RECALL" && <Recall t={t} who={who} p={p} />}
      {t?.kind === "LIST" && <Many t={t} who={who} />}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, Timer, TriangleAlert, Wand2, Wrench } from "lucide-react";
import { Flash } from "@/components/flash";
import { Card, headerBtnCls, PageHeader } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { closeGaps, insertRun, machineFits, mouldClashes, moveRun, type PlanContext, type PlanRun, type Spot } from "@/lib/machine-plan";
import { DAY, dayStart, dueEnd, fmtDay, fmtDuration, fmtMoment, fmtTime, HOUR, MIN, plantDay } from "@/lib/plant-time";
import { coverPart } from "@/lib/plan-orders";
import { href } from "@/lib/url";
import type { JobOutcome } from "@/server/services/job-run";
import type { PlanBoardData, PlanPoWeek } from "@/server/services/planning";
import { closeGapsAction, moveAction, placeAction } from "@/app/(app)/planning/actions";
import { JobList, PlanFilters, usePlanFilters } from "./job-list";
import { ALL, pickedFor, poName } from "./orders-for";
import { BlockPanel, ChangeTimePanel, RunPanel, type Send } from "./panels";
import { SuggestPanel } from "./suggest-plan";
import { VIEWS, type PlanView } from "./views";

const SNAP = 15 * MIN;
const snap = (t: number) => Math.round(t / SNAP) * SNAP;
const HATCH = "repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 45%, transparent) 0 2px, transparent 2px 6px)";

const STYLE = {
  waiting: "border-primary/40 bg-primary-soft text-primary-ink", running: "border-primary bg-primary text-on-primary",
  late: "border-danger-ink/50 bg-danger-bg text-danger-ink", done: "border-line bg-surface-sunken text-ink-3", blocked: "border-warn-ink/40 bg-warn-bg text-warn-ink",
  notDone: "border-dashed border-danger-ink bg-surface text-danger-ink",
} as const;

interface Drag { id: string; machineId: string; start: number; moved: boolean; x: number; from: number }

/** The machine plan: the jobs to plan beside one timeline row per machine. Times are worked out here as the planner works, then saved by the server. */
export function PlanBoard({ data, outcomes, news, view, manage, demandLink, flash }: { data: PlanBoardData; outcomes: Record<string, JobOutcome>; news: React.ReactNode; view: PlanView; manage: boolean; demandLink: boolean; flash: { ok?: string; error?: string } }) {
  const { from, days, jobs, poWeeks, stock } = data;
  const [ctx, setCtx] = useOptimistic<PlanContext>(data.ctx);
  const [busy, start] = useTransition();
  const [note, setNote] = useState<{ ok?: string; error?: string }>(flash);
  const [picked, setPicked] = useState<string | null>(null), [qty, setQty] = useState(""), [what, setWhat] = useState<string>(ALL);
  const [panel, setPanel] = useState<"suggest" | "block" | "change" | { run: string } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [preview, setPreview] = useState<Spot | null>(null); // where the machine under the pointer would put the part picked on the left
  const suppressClick = useRef(false);

  const t0 = dayStart(from), t1 = t0 + days * DAY, { width, tick } = VIEWS[view];
  const pct = (t: number) => ((Math.min(Math.max(t, t0), t1) - t0) / (t1 - t0)) * 100;
  // what each job is for: the deliveries it covers, picked for it or the ones due first
  const covers = useMemo(() => new Map([...new Set(ctx.runs.map((r) => r.fgItemId))].flatMap((id) => (id ? [[id, coverPart(ctx, id, poWeeks[id], stock[id])] as const] : []))), [ctx, poWeeks, stock]);
  const linesOf = useMemo(() => {
    const m = new Map<string, PlanPoWeek[]>();
    for (const c of covers.values()) for (const l of c.lines) for (const j of l.jobs) m.set(j.id, [...(m.get(j.id) ?? []), l.delivery]);
    return m;
  }, [covers]);
  const lateBy = (r: PlanRun) => { const due = linesOf.get(r.id)?.[0].due; return due && r.end > dueEnd(due) ? due : null; };
  const clashes = useMemo(() => mouldClashes(ctx), [ctx]);

  const ahead = ctx.runs.filter((r) => r.kind === "JOB" && r.end > ctx.now);
  const changes = ahead.filter((r) => r.setupMin > 0 && r.start >= ctx.now);
  const late = ahead.filter((r) => lateBy(r)).length;

  const filters = usePlanFilters(jobs, ctx, poWeeks, stock);
  const job = jobs.find((j) => j.fgItemId === picked), part = job ? ctx.parts[job.fgItemId] : undefined;
  const pick = (id: string | null) => { setPicked(id); setWhat(ALL); setQty(String(jobs.find((j) => j.fgItemId === id)?.qty ?? "")); setNote({}); };

  const act = (action: Parameters<Send>[0], done?: () => void, guess?: () => PlanContext) => start(async () => {
    if (guess) setCtx(guess());
    setNote({});
    // the message and the closing panel wait for the new figures, so they never disagree
    try { const r = await action(); start(() => { setNote(r); if ("ok" in r) done?.(); }); }
    catch { setNote({ error: "Could not save. Check the connection and try again." }); }
  });
  useEffect(() => {
    if (!panel) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setPanel(null); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [panel]);
  const send: Send = (action, done) => act(action, done);
  const place = (machineId: string, at: number) => {
    if (!job || !part) return;
    const count = Number(qty);
    if (!(Number.isInteger(count) && count > 0)) { setNote({ error: "Enter a whole number above 0 for the quantity." }); return; }
    const m = ctx.machines.find((x) => x.id === machineId)!;
    if (!machineFits(m, part)) { setNote({ error: `${m.code} is ${m.tonnage ?? "?"} T. ${part.mould} needs at least ${part.minTonnage} T.` }); return; }
    if (!part.secPerPart) return;
    const goal = pickedFor(what, job.demandLineId);
    act(() => placeAction({ machineId, fgItemId: job.fgItemId, qty: count, start: at, ...goal }), () => setPicked(null),
      () => insertRun(ctx, { id: "new:placed", machineId, kind: "JOB", start: at, end: at, setupMin: 0, qty: count, fgItemId: job.fgItemId, mouldId: part.mouldId, ...goal, note: "" }));
  };

  // Dragging a waiting job with the mouse. Touch scrolls the board instead; the job's panel moves it there.
  const onMove = useRef<(e: PointerEvent) => void>(() => {}), onUp = useRef<() => void>(() => {});
  useEffect(() => {
    onMove.current = (e) => {
      if (!drag) return;
      const row = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest<HTMLElement>("[data-machine]")).find(Boolean);
      const w = document.querySelector<HTMLElement>("[data-machine]")?.getBoundingClientRect().width ?? 1;
      const moved = drag.moved || Math.abs(e.clientX - drag.x) > 4 || (!!row && row.dataset.machine !== drag.machineId);
      setDrag({ ...drag, moved, machineId: row?.dataset.machine ?? drag.machineId, start: snap(drag.from + ((e.clientX - drag.x) / w) * (t1 - t0)) });
    };
    onUp.current = () => {
      if (!drag) return;
      setDrag(null);
      if (!drag.moved) return;
      suppressClick.current = true;
      setTimeout(() => { suppressClick.current = false; }, 0);
      const run = ctx.runs.find((r) => r.id === drag.id), p = run?.fgItemId ? ctx.parts[run.fgItemId] : undefined, m = ctx.machines.find((x) => x.id === drag.machineId);
      if (!run || !m) return;
      if (p && !machineFits(m, p)) { setNote({ error: `${m.code} is ${m.tonnage ?? "?"} T. ${p.mould} needs at least ${p.minTonnage} T.` }); return; }
      act(() => moveAction(drag.id, drag.machineId, drag.start), undefined, () => moveRun(ctx, drag.id, drag.machineId, drag.start));
    };
  });
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => onMove.current(e), up = () => onUp.current();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setDrag(null); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("keydown", key); };
  }, [dragging]);

  // Open on the current time, not at midnight.
  const scroller = useRef<HTMLDivElement>(null);
  const nowAt = ctx.now >= t0 && ctx.now < t1 ? Math.max(0, (data.ctx.now - t0 - 2 * HOUR) / (t1 - t0)) : 0;
  const firstNow = useRef(nowAt);
  useEffect(() => { firstNow.current = nowAt; });
  useEffect(() => { const el = scroller.current; if (el) el.scrollLeft = firstNow.current * (el.scrollWidth - 96); }, [view, from]);

  const open = panel && typeof panel === "object" ? ctx.runs.find((r) => r.id === panel.run) : undefined;
  const close = () => { setPanel(null); };
  const show = (p: typeof panel) => { setNote({}); setPanel(p); };
  const today = plantDay(ctx.now);
  const go = (d: string, v: PlanView = view) => href("/planning", { view: v === "3days" ? undefined : v, from: d === today ? undefined : d });
  const step = (k: number) => plantDay(t0 + k * days * DAY + HOUR);
  const base = { ctx, send, busy, error: note.error ?? null, onClose: close };
  const ticks = Array.from({ length: Math.round((days * 24) / tick) }, (_, i) => t0 + i * tick * HOUR);

  return (
    <div>
      <PageHeader title="Machine plan" subtitle="Each job takes its mould change plus quantity × time per part. Machines run day and night."
        right={<>
          <a href="/api/v1/plan-file" className={headerBtnCls}><Download size={16} aria-hidden />Download Excel</a>
          {manage && <Link href="/planning/import" className={headerBtnCls}><FileSpreadsheet size={16} aria-hidden />Upload Excel</Link>}
          {manage && <Button size="sm" onClick={() => show("suggest")}><Wand2 size={16} aria-hidden />Suggest plan</Button>}
        </>} />
      {!panel && <div className="mb-4 empty:hidden" aria-live="polite"><Flash error={note.error} ok={note.ok} /></div>}
      {news}

      {jobs.length > 0 && <PlanFilters f={filters} total={jobs.length} />}
      <div className={cn("grid gap-4", jobs.length > 0 && "lg:grid-cols-[17rem_minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)]")}>
        <JobList jobs={jobs} found={filters.found} filtering={filters.filtering} cust={filters.cust} onClear={filters.clear} today={filters.today} weekOk={filters.weekOk} ctx={ctx} poWeeks={poWeeks} stock={stock} demandLink={demandLink} manage={manage} picked={picked} qty={qty} what={what} busy={busy} onPick={pick} onQty={setQty} onWhat={(w, q) => { setWhat(w); if (q) setQty(String(q)); }} onPlace={(_, s) => { setPreview(null); place(s.machineId, s.start); }} onPreview={setPreview} />

        <Card className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <Link href={go(step(-1))} scroll={false} aria-label="Earlier" className={cn(headerBtnCls, "px-2.5")}><ChevronLeft size={18} aria-hidden /></Link>
              <Link href={go(today)} scroll={false} className={headerBtnCls}>Today</Link>
              <Link href={go(step(1))} scroll={false} aria-label="Later" className={cn(headerBtnCls, "px-2.5")}><ChevronRight size={18} aria-hidden /></Link>
              <span className="ml-2 text-sm font-semibold">{fmtDay(t0)}{days > 1 && ` to ${fmtDay(t1 - HOUR)}`}</span>
            </div>
            <nav aria-label="Time shown" className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
              {(Object.keys(VIEWS) as PlanView[]).map((v) => <Link key={v} href={go(from, v)} scroll={false} aria-current={v === view ? "page" : undefined} className={cn("rounded-md px-3 py-1.5 text-sm font-medium text-ink-2", v === view && "bg-surface font-semibold text-ink shadow-sm")}>{VIEWS[v].label}</Link>)}
            </nav>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
            <p className="text-ink-2">
              {ahead.length} job{ahead.length === 1 ? "" : "s"} on the plan, {fmtDuration(changes.reduce((a, r) => a + r.setupMin, 0))} of mould changes ahead
              {late > 0 && <>, <b className="font-semibold text-danger-ink">{late} late</b></>}
              {clashes.size > 0 && <>, <b className="font-semibold text-danger-ink">{clashes.size} with the mould in two places</b></>}
            </p>
            {manage && <div className="flex flex-wrap gap-1">
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => act(closeGapsAction, undefined, () => closeGaps(ctx))}>Close gaps</Button>
              <Button variant="ghost" size="sm" onClick={() => show("block")}><Wrench size={16} aria-hidden />Block a machine</Button>
              <Button variant="ghost" size="sm" onClick={() => show("change")}><Timer size={16} aria-hidden />Mould change: {fmtDuration(ctx.changeMin)}</Button>
            </div>}
          </div>

          {preview && (preview.end <= t0 || preview.start >= t1) && <p role="status" className="rounded-[10px] border border-dashed border-primary px-3 py-2 text-sm text-primary-ink">That spot is {fmtMoment(preview.start)} to {fmtMoment(preview.end)}, outside the days shown. Use the arrows or Week and Month to see it.</p>}
          {job && part && manage && <p className="rounded-[10px] bg-primary-soft px-3 py-2 text-sm text-primary-ink">Tap a time on a machine to plan {part.code} there. Machines that are too small for {part.mould} are faded.</p>}

          <div ref={scroller} className="relative max-h-[calc(100dvh-13rem)] overflow-auto rounded-[10px] border border-line" tabIndex={0} role="region" aria-label="Machine timeline">
            <div style={{ minWidth: width }}>
              <div className="sticky top-0 z-30 flex border-b border-line bg-surface">
                <div className="sticky left-0 z-10 w-20 flex-none border-r border-line bg-surface md:w-24" />
                <div className="relative h-12 flex-1">
                  {Array.from({ length: days }, (_, i) => t0 + i * DAY).map((d) => (
                    <span key={d} style={{ left: `${pct(d)}%`, width: `${100 / days}%` }} className={cn("absolute top-0 h-full truncate border-l border-line px-1.5 pt-1 text-[13px] font-semibold first:border-l-0", plantDay(d) === today ? "text-primary-ink" : "text-ink-2")}>
                      {view === "month" ? fmtDay(d).split(" ").slice(1).join(" ") : fmtDay(d)}
                    </span>
                  ))}
                  {tick < 24 && ticks.map((t) => <span key={t} style={{ left: `${pct(t)}%` }} className="absolute bottom-0.5 px-1.5 text-xs tabular-nums text-ink-3">{fmtTime(t)}</span>)}
                </div>
              </div>

              {ctx.machines.map((m) => {
                const fits = !part || machineFits(m, part);
                const runs = ctx.runs.filter((r) => r.machineId === m.id && r.end > r.start && r.end > t0 && r.start < t1);
                return (
                  <div key={m.id} className="flex border-b border-line last:border-b-0">
                    <div className="sticky left-0 z-20 flex w-20 flex-none flex-col justify-center border-r border-line bg-surface px-2.5 md:w-24">
                      <span className="text-sm font-semibold">{m.code}</span><span className="text-xs text-ink-3">{m.tonnage ?? "?"} T</span>
                    </div>
                    <div data-machine={m.id} className={cn("relative h-14 flex-1", !fits && "opacity-35", part && fits && manage && "cursor-copy bg-primary-soft/30")}
                      onClick={(e) => {
                        if (!part || !manage || busy || e.target !== e.currentTarget) return;
                        const box = e.currentTarget.getBoundingClientRect();
                        place(m.id, snap(t0 + ((e.clientX - box.left) / box.width) * (t1 - t0)));
                      }}>
                      {ticks.slice(1).map((t) => <span key={t} aria-hidden style={{ left: `${pct(t)}%` }} className={cn("pointer-events-none absolute inset-y-0 w-px", (t - t0) % DAY === 0 ? "bg-border" : "bg-line")} />)}
                      {runs.map((r) => <Bar key={r.id} run={r} ctx={ctx} left={pct(r.start)} width={pct(r.end) - pct(r.start)} t0={t0} late={lateBy(r) !== null} lines={linesOf.get(r.id)} clash={clashes.has(r.id)} outcome={outcomes[r.id]} machine={m.code}
                        faded={drag?.moved === true && drag.id === r.id} draggable={manage && !busy && r.start >= ctx.now && !r.id.startsWith("new:")}
                        onOpen={() => { if (!suppressClick.current && !r.id.startsWith("new:")) show({ run: r.id }); }}
                        onGrab={(x) => setDrag({ id: r.id, machineId: m.id, start: r.start, from: r.start, x, moved: false })} />)}
                      {drag?.moved && drag.machineId === m.id && <Ghost drag={drag} run={ctx.runs.find((r) => r.id === drag.id)} pct={pct} />}
                      {preview && preview.machineId === m.id && part && <Preview spot={preview} code={part.code} pct={pct} />}
                      {ctx.now >= t0 && ctx.now < t1 && <span aria-hidden style={{ left: `${pct(ctx.now)}%` }} className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-danger" />}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          {ctx.machines.length === 0 && <p className="text-sm text-ink-3">There are no machines yet. Add them under Maintenance, Machines.</p>}
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-ink-2" aria-label="What the colours mean">
            {([["waiting", "Waiting"], ["running", "Running now"], ["late", "Finishes late"], ["blocked", "Maintenance or trial"], ["done", "Finished"], ["notDone", "Not done"]] as const).map(([k, t]) => <li key={k} className="flex items-center gap-1.5"><span aria-hidden className={cn("size-3.5 rounded border", STYLE[k])} />{t}</li>)}
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3.5 w-5 rounded border border-border-strong text-ink-2" style={{ background: HATCH }} />Mould change</li>
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3.5 w-0.5 bg-danger" />Now</li>
          </ul>
        </Card>
      </div>

      {open && <RunPanel key={open.id} {...base} run={open} outcome={outcomes[open.id]} manage={manage} demandLink={demandLink} cover={open.fgItemId ? covers.get(open.fgItemId) : undefined} late={lateBy(open)} clash={clashes.get(open.id)} poWeeks={open.fgItemId ? poWeeks[open.fgItemId] ?? [] : []} />}
      {panel === "suggest" && <SuggestPanel {...base} data={data} />}
      {panel === "block" && <BlockPanel {...base} />}
      {panel === "change" && <ChangeTimePanel {...base} />}
    </div>
  );
}

function Bar({ run, ctx, lines, left, width, t0, late, clash, outcome, machine, faded, draggable, onOpen, onGrab }: {
  run: PlanRun; ctx: PlanContext; lines?: PlanPoWeek[]; left: number; width: number; t0: number; late: boolean; clash: boolean; outcome?: JobOutcome; machine: string; faded: boolean; draggable: boolean; onOpen: () => void; onGrab: (x: number) => void;
}) {
  const part = run.fgItemId ? ctx.parts[run.fgItemId] : undefined;
  const name = run.kind === "JOB" ? part?.code ?? "Job" : run.kind === "PM" ? "Maintenance" : "Trial";
  const kind = outcome?.result === "NOT_DONE" ? "notDone" : run.end <= ctx.now ? "done" : run.kind !== "JOB" ? "blocked" : late || clash ? "late" : run.start < ctx.now ? "running" : "waiting";
  const shown = run.end - Math.max(run.start, t0), setup = Math.max(0, run.start + run.setupMin * MIN - Math.max(run.start, t0));
  const what = `${name}${run.qty ? ` ${run.qty.toLocaleString("en-IN")} pcs` : ""}`;
  const who = lines ? `, for ${lines[0].customer}, ${poName(lines[0])}${lines.length > 1 ? ` and ${lines.length - 1} more deliver${lines.length === 2 ? "y" : "ies"}` : ""}` : run.forStock ? ", for stock" : "";
  const about = `${machine}, ${fmtMoment(run.start)} to ${fmtMoment(run.end)}${run.setupMin ? `, mould change ${fmtDuration(run.setupMin)}` : ""}${late ? ", finishes late" : ""}${clash ? ", mould in two places" : ""}${outcome ? `, ${outcome.made.toLocaleString("en-IN")} made` : ""}${kind === "notDone" ? ", not done" : ""}${who}`;
  return (
    <button type="button" title={`${what}, ${about}`} aria-label={`${what}, ${about}`} onClick={onOpen}
      onPointerDown={(e) => { if (draggable && e.button === 0 && e.pointerType !== "touch") { e.preventDefault(); e.currentTarget.focus(); onGrab(e.clientX); } }}
      style={{ left: `${left}%`, width: `${width}%` }}
      className={cn("absolute inset-y-1.5 flex min-w-1 select-none overflow-hidden rounded-md border text-left focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-focus", STYLE[kind], draggable ? "cursor-grab" : "cursor-pointer", faded && "opacity-40")}>
      {setup > 0 && <span aria-hidden className="h-full flex-none" style={{ width: `${(setup / shown) * 100}%`, background: HATCH }} />}
      <span className="@container min-w-0 flex-1 py-1 leading-tight">
        <span className="hidden px-1.5 @min-[2.75rem]:flex items-center gap-1 text-[13px] font-semibold">{(late || clash) && <TriangleAlert size={13} aria-hidden className="flex-none" />}<span className="truncate">{name}</span></span>
        <span className="hidden truncate px-1.5 text-xs @min-[2.75rem]:block">{run.qty ? `${run.qty.toLocaleString("en-IN")} pcs` : run.note}</span>
      </span>
    </button>
  );
}

/** Where a suggested machine would put the part: dashed, with the mould change hatched. Only a preview; nothing is planned. */
function Preview({ spot, code, pct }: { spot: Spot; code: string; pct: (t: number) => number }) {
  const left = pct(spot.start), width = pct(spot.end) - left, setup = Math.min(1, (spot.setupMin * MIN) / Math.max(1, spot.end - spot.start));
  if (width <= 0) return null;
  return (
    <span aria-hidden style={{ left: `${left}%`, width: `${width}%` }} className={cn("pointer-events-none absolute inset-y-1 z-20 flex overflow-hidden rounded-md border-2 border-dashed bg-primary-soft/80", spot.late ? "border-danger" : "border-primary")}>
      {setup > 0 && <span className="h-full flex-none" style={{ width: `${setup * 100}%`, background: HATCH }} />}
      <span className="min-w-0 flex-1 truncate px-1.5 py-1 text-[13px] font-semibold text-primary-ink">{code}<span className="block text-xs font-normal">{fmtTime(spot.start)} to {fmtTime(spot.end)}{spot.late ? ", late" : ""}</span></span>
    </span>
  );
}

function Ghost({ drag, run, pct }: { drag: Drag; run?: PlanRun; pct: (t: number) => number }) {
  if (!run) return null;
  return (
    <span aria-hidden style={{ left: `${pct(drag.start)}%`, width: `${pct(drag.start + run.end - run.start) - pct(drag.start)}%` }} className="pointer-events-none absolute inset-y-1 z-20 rounded-md border-2 border-dashed border-primary bg-primary-soft/70">
      <span className="absolute left-1 top-1 whitespace-nowrap rounded bg-primary px-1.5 py-0.5 text-xs font-semibold text-on-primary">{fmtTime(drag.start)}</span>
    </span>
  );
}

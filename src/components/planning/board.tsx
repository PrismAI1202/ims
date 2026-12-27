"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useOptimistic, useRef, useState, useSyncExternalStore, useTransition, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { ChevronLeft, ChevronRight, Columns3, Download, FileSpreadsheet, Rows3, Timer, TriangleAlert, Truck, Wand2, Wrench } from "lucide-react";
import { Flash } from "@/components/flash";
import { Card, headerBtnCls } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { DayJump } from "@/components/ui/date-picker";
import { canRunOn, closeGaps, insertRun, mouldClashes, moveRun, whyNotOn, type PlanContext, type PlanRun, type Spot } from "@/lib/machine-plan";
import { DAY, dayStart, dueEnd, fmtDay, fmtDuration, fmtMoment, fmtTime, HOUR, MIN, plantDay } from "@/lib/plant-time";
import { freeStock, mostParts, newShorts, planNeeds, readyAt, shortFor, stopped, stopText } from "@/lib/plan-materials";
import { coverPart } from "@/lib/plan-orders";
import { toast } from "@/lib/toast";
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
const MAX_DAYS = 180; // how far one board scrolls on; Later opens a new one from there
const snap = (t: number) => Math.round(t / SNAP) * SNAP;
const HATCH = "repeating-linear-gradient(135deg, color-mix(in srgb, currentColor 45%, transparent) 0 2px, transparent 2px 6px)";

const STYLE = {
  waiting: "border-primary/40 bg-primary-soft text-primary-ink", running: "border-primary bg-primary text-on-primary",
  late: "border-danger-ink/50 bg-danger-bg text-danger-ink", done: "border-line bg-surface-sunken text-ink-3", blocked: "border-warn-ink/40 bg-warn-bg text-warn-ink",
  notDone: "border-dashed border-danger-ink bg-surface text-danger-ink",
} as const;

// The board layout this person chose, kept in the browser.
type Orient = "down" | "across";
const ORIENT_KEY = "ims-plan-orient", ORIENT_EVENT = "ims-plan-orient-change";
let chosen: Orient | null = null; // still works for this visit when the browser blocks storage
const readOrient = (): Orient | null => {
  try { const v = window.localStorage.getItem(ORIENT_KEY); if (v === "down" || v === "across") return v; } catch { /* storage is blocked */ }
  return chosen;
};
const saveOrient = (o: Orient) => {
  chosen = o;
  try { window.localStorage.setItem(ORIENT_KEY, o); } catch { /* storage is blocked */ }
  window.dispatchEvent(new Event(ORIENT_EVENT));
};
const onOrient = (cb: () => void) => {
  window.addEventListener(ORIENT_EVENT, cb); window.addEventListener("storage", cb);
  return () => { window.removeEventListener(ORIENT_EVENT, cb); window.removeEventListener("storage", cb); };
};

interface Drag { id: string; machineId: string; start: number; moved: boolean; x: number; from: number }

/** The machine plan: the jobs to plan beside one timeline row per machine. Times are worked out here as the planner works, then saved by the server. */
export function PlanBoard({ data, outcomes, news, view, manage, demandLink, flash }: { data: PlanBoardData; outcomes: Record<string, JobOutcome>; news: React.ReactNode; view: PlanView; manage: boolean; demandLink: boolean; flash: { error?: string } }) {
  const { from, days: base, jobs, poWeeks, stock, materials } = data;
  const router = useRouter();
  const [ctx, setCtx] = useOptimistic<PlanContext>(data.ctx);
  const [busy, start] = useTransition();
  const [note, setNote] = useState<{ error?: string }>(flash);
  const [picked, setPicked] = useState<string | null>(null), [qty, setQty] = useState(""), [what, setWhat] = useState<string>(ALL);
  const [panel, setPanel] = useState<"suggest" | "block" | "change" | { run: string } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [preview, setPreview] = useState<Spot | null>(null); // where the machine under the pointer would put the part picked on the left
  const suppressClick = useRef(false);
  // Machines down (a row each, time across) or machines across (a column each, time down). Few machines default to across; the choice is remembered.
  const saved = useSyncExternalStore(onOrient, readOrient, () => null);
  const orient = saved ?? (data.ctx.machines.length <= 8 ? "across" : "down");
  const vertical = orient === "across";

  // The board starts with twice the days asked for and grows as the planner scrolls towards its end. The data already holds everything still to come.
  const [grown, setGrown] = useState({ from, days: 0 });
  const days = Math.max(base * 2, grown.from === from ? grown.days : 0);
  const [seen, setSeen] = useState<{ from: string; a: string; b: string } | null>(null); // the first and last day in sight
  const { width, height, tick } = VIEWS[view], pxDay = (vertical ? height : width) / base;
  const t0 = dayStart(from), t1 = t0 + days * DAY;
  const inSight = seen?.from === from ? seen : { from, a: from, b: plantDay(t0 + base * DAY - HOUR) };
  const drawFrom = dayStart(inSight.a) - base * DAY, drawTo = dayStart(inSight.b) + (base + 1) * DAY; // grid lines are drawn only around what is in sight
  const near = (t: number) => t >= drawFrom && t <= drawTo;
  const pct = (t: number) => ((Math.min(Math.max(t, t0), t1) - t0) / (t1 - t0)) * 100;
  /** Where a stretch of time sits on its machine's lane, whichever way the board runs. */
  const span = (a: number, b: number): CSSProperties => (vertical ? { top: `${pct(a)}%`, height: `${pct(b) - pct(a)}%` } : { left: `${pct(a)}%`, width: `${pct(b) - pct(a)}%` });
  // what each job is for: the deliveries it covers, picked for it or the ones due first
  const covers = useMemo(() => new Map([...new Set(ctx.runs.map((r) => r.fgItemId))].flatMap((id) => (id ? [[id, coverPart(ctx, id, poWeeks[id], stock[id])] as const] : []))), [ctx, poWeeks, stock]);
  const linesOf = useMemo(() => {
    const m = new Map<string, PlanPoWeek[]>();
    for (const c of covers.values()) for (const l of c.lines) for (const j of l.jobs) m.set(j.id, [...(m.get(j.id) ?? []), l.delivery]);
    return m;
  }, [covers]);
  const lateBy = (r: PlanRun) => { const due = linesOf.get(r.id)?.[0].due; return due && r.end > dueEnd(due) ? due : null; };
  const clashes = useMemo(() => mouldClashes(ctx), [ctx]);

  // material: what the plan leaves free, the planned jobs it can't cover, and the ones that wait for a delivery
  const free = useMemo(() => freeStock(ctx.runs, materials, ctx.now), [ctx, materials]);
  const needs = useMemo(() => planNeeds(ctx.runs, materials, ctx.now), [ctx, materials]);

  const ahead = ctx.runs.filter((r) => r.kind === "JOB" && r.end > ctx.now);
  const changes = ahead.filter((r) => r.setupMin > 0 && r.start >= ctx.now);
  const late = ahead.filter((r) => lateBy(r)).length, noMaterial = ahead.filter((r) => stopped(needs.get(r.id)?.short)).length;
  const onDelivery = ahead.filter((r) => needs.get(r.id)?.waits.length && !stopped(needs.get(r.id)?.short)).length;

  const filters = usePlanFilters(jobs, ctx, poWeeks, stock);
  const job = jobs.find((j) => j.fgItemId === picked), part = job ? ctx.parts[job.fgItemId] : undefined;
  const readyOn = job ? readyAt(job.fgItemId, Number(qty) || 0, free, materials, ctx.now) : null, ready = readyOn && readyOn > ctx.now ? readyOn : null; // the day after the last delivery the picked part needs
  const pick = (id: string | null) => { setPicked(id); setWhat(ALL); setQty(String(jobs.find((j) => j.fgItemId === id)?.qty ?? "")); setNote({}); };

  const act = (action: Parameters<Send>[0], done?: () => void, guess?: () => PlanContext) => start(async () => {
    if (guess) setCtx(guess());
    setNote({});
    // the message and the closing panel wait for the new figures, so they never disagree
    try { const r = await action(); start(() => { if ("error" in r) return setNote(r); toast(r.ok); done?.(); }); }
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
    const why = whyNotOn(part, m);
    if (why) { setNote({ error: why }); return; }
    const short = shortFor(job.fgItemId, count, free, materials);
    if (stopped(short)) { setNote({ error: stopText(`${count.toLocaleString("en-IN")} ${part.code}`, short, mostParts(job.fgItemId, count, free, materials)) }); return; }
    const goal = pickedFor(what, job.demandLineId), id = "new:placed";
    const next = insertRun(ctx, { id, machineId, kind: "JOB", start: at, end: at, setupMin: 0, qty: count, fgItemId: job.fgItemId, mouldId: part.mouldId, ...goal, note: "" });
    const early = newShorts(next.runs, [id], materials, ctx.now).get(id);
    if (stopped(early)) { setNote({ error: stopText(`${count.toLocaleString("en-IN")} ${part.code}`, early!, 0) }); return; }
    act(() => placeAction({ machineId, fgItemId: job.fgItemId, qty: count, start: at, ...goal }), () => setPicked(null), () => next);
  };

  // Dragging a waiting job with the mouse. Touch scrolls the board instead; the job's panel moves it there.
  const onMove = useRef<(e: PointerEvent) => void>(() => {}), onUp = useRef<() => void>(() => {});
  useEffect(() => {
    onMove.current = (e) => {
      if (!drag) return;
      const row = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest<HTMLElement>("[data-machine]")).find(Boolean);
      const box = document.querySelector<HTMLElement>("[data-machine]")?.getBoundingClientRect(), w = (vertical ? box?.height : box?.width) ?? 1, c = vertical ? e.clientY : e.clientX;
      const moved = drag.moved || Math.abs(c - drag.x) > 4 || (!!row && row.dataset.machine !== drag.machineId);
      setDrag({ ...drag, moved, machineId: row?.dataset.machine ?? drag.machineId, start: snap(drag.from + ((c - drag.x) / w) * (t1 - t0)) });
    };
    onUp.current = () => {
      if (!drag) return;
      setDrag(null);
      if (!drag.moved) return;
      suppressClick.current = true;
      setTimeout(() => { suppressClick.current = false; }, 0);
      const run = ctx.runs.find((r) => r.id === drag.id), p = run?.fgItemId ? ctx.parts[run.fgItemId] : undefined, m = ctx.machines.find((x) => x.id === drag.machineId);
      if (!run || !m) return;
      const why = p ? whyNotOn(p, m) : null;
      if (why) { setNote({ error: why }); return; }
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

  const today = plantDay(ctx.now);
  const go = (d: string, v: PlanView = view) => href("/planning", { view: v === "3days" ? undefined : v, from: d === today ? undefined : d });

  const scroller = useRef<HTMLDivElement>(null);
  const at = useRef<{ from: string; t: number } | null>(null); // the time at the board's leading edge
  const grow = (n: number) => setGrown((g) => ({ from, days: Math.min(MAX_DAYS, Math.max(n, g.from === from ? g.days : 0)) }));
  /** After any scroll: say which days are in sight, and add more days before the end is reached. */
  const look = () => {
    const el = scroller.current;
    if (!el) return;
    const pos = vertical ? el.scrollTop : el.scrollLeft, size = Math.max(0, vertical ? el.clientHeight - 32 : el.clientWidth - 96);
    const t = t0 + (pos / pxDay) * DAY, a = plantDay(t + 10 * MIN), b = plantDay(t + (size / pxDay) * DAY - 10 * MIN);
    at.current = { from, t };
    setSeen((s) => (s?.from === from && s.a === a && s.b === b ? s : { from, a, b }));
    if (days < MAX_DAYS && pos + 2 * size > days * pxDay) grow(days + base);
  };
  const scrollToTime = (t: number, smooth: boolean) => {
    const pos = Math.max(0, ((t - t0) / DAY) * pxDay), calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    scroller.current?.scrollTo({ top: vertical ? pos : 0, left: vertical ? 0 : pos, behavior: smooth && !calm ? "smooth" : "instant" });
  };
  /** Moves the board to a day: scrolls when the board can hold it, opens a new board when it can't (days before this one, or very far ahead). */
  const moveTo = (day: string) => {
    const t = dayStart(day), need = (t - t0) / DAY + 2 * base;
    if (t < t0 || need > MAX_DAYS) { router.push(go(day), { scroll: false }); return; }
    if (need > days) flushSync(() => grow(need));
    scrollToTime(day === today ? ctx.now - 2 * HOUR : t, true);
  };
  const step = (k: number) => moveTo(plantDay(dayStart(inSight.a) + k * base * DAY + HOUR));

  // Open on the current time, not at midnight. Changing the view or the layout keeps the time in sight.
  // Placed before the browser paints or reports a scroll of its own, which would lose the time.
  const settle = useRef(() => {}), report = useRef(() => {});
  useLayoutEffect(() => {
    settle.current = () => scrollToTime(at.current?.from === from ? at.current.t : from === today ? ctx.now - 2 * HOUR : t0, false);
    report.current = look;
  });
  useLayoutEffect(() => {
    settle.current();
    const id = requestAnimationFrame(() => report.current());
    return () => cancelAnimationFrame(id);
  }, [view, from, vertical]);

  const open = panel && typeof panel === "object" ? ctx.runs.find((r) => r.id === panel.run) : undefined;
  const close = () => { setPanel(null); };
  const show = (p: typeof panel) => { setNote({}); setPanel(p); };
  const panelProps = { ctx, send, busy, error: note.error ?? null, onClose: close };
  const ticks = Array.from({ length: Math.round((days * 24) / tick) }, (_, i) => t0 + i * tick * HOUR).filter(near);
  const dayMarks = Array.from({ length: days }, (_, i) => t0 + i * DAY).filter(near);
  const away = preview && (preview.start >= dayStart(inSight.b) + DAY || preview.end <= dayStart(inSight.a));

  /** One machine's stretch of time: a row when machines run down the board, a column when they run across it. */
  const lane = (m: PlanContext["machines"][number]) => {
    const fits = !part || canRunOn(m, part);
    const runs = ctx.runs.filter((r) => r.machineId === m.id && r.end > r.start && r.end > t0 && r.start < t1);
    const cell = (
      <div key={m.id} data-machine={m.id} className={cn("relative flex-1", vertical ? "min-w-[7rem] border-l border-line first:border-l-0" : "min-h-14", !fits && "opacity-35", part && fits && manage && "cursor-copy bg-primary-soft/30")}
        onClick={(e) => {
          if (!part || !manage || busy || e.target !== e.currentTarget) return;
          const box = e.currentTarget.getBoundingClientRect(), f = vertical ? (e.clientY - box.top) / box.height : (e.clientX - box.left) / box.width;
          place(m.id, snap(t0 + f * (t1 - t0)));
        }}>
        {ticks.filter((t) => t > t0).map((t) => <span key={t} aria-hidden style={vertical ? { top: `${pct(t)}%` } : { left: `${pct(t)}%` }} className={cn("pointer-events-none absolute", vertical ? "inset-x-0 h-px" : "inset-y-0 w-px", (t - t0) % DAY === 0 ? "bg-border" : "bg-line")} />)}
        {runs.map((r) => <Bar key={r.id} run={r} ctx={ctx} box={span(r.start, r.end)} vertical={vertical} pxDay={pxDay} t0={t0} late={lateBy(r) !== null} lines={linesOf.get(r.id)} clash={clashes.has(r.id)} short={stopped(needs.get(r.id)?.short)} waits={!!needs.get(r.id)?.waits.length} outcome={outcomes[r.id]} machine={m.code}
          faded={drag?.moved === true && drag.id === r.id} draggable={manage && !busy && r.start >= ctx.now && !r.id.startsWith("new:")}
          onOpen={() => { if (!suppressClick.current && !r.id.startsWith("new:")) show({ run: r.id }); }}
          onGrab={(x) => setDrag({ id: r.id, machineId: m.id, start: r.start, from: r.start, x, moved: false })} />)}
        {drag?.moved && drag.machineId === m.id && <Ghost drag={drag} run={ctx.runs.find((r) => r.id === drag.id)} span={span} vertical={vertical} />}
        {preview && preview.machineId === m.id && part && <Preview spot={preview} code={part.code} span={span} vertical={vertical} hidden={preview.end <= t0 || preview.start >= t1} />}
        {ctx.now >= t0 && ctx.now < t1 && <span aria-hidden style={vertical ? { top: `${pct(ctx.now)}%` } : { left: `${pct(ctx.now)}%` }} className={cn("pointer-events-none absolute z-10 bg-danger", vertical ? "inset-x-0 h-0.5" : "inset-y-0 w-0.5")} />}
      </div>
    );
    if (vertical) return cell;
    return (
      <div key={m.id} className="flex max-h-28 flex-1 border-b border-line last:border-b-0">
        <div className="sticky left-0 z-20 flex w-24 flex-none flex-col justify-center border-r border-line bg-surface px-2.5">
          <span className="text-sm font-semibold">{m.code}</span><span className="text-xs text-ink-3">{m.tonnage ?? "?"} T</span>
        </div>
        {cell}
      </div>
    );
  };

  return (
    // From a laptop up the page is exactly one screen: the list and the board each scroll inside their own card.
    <div className="flex flex-col gap-4 lg:h-[calc(100dvh-12.5rem)] lg:min-h-[32rem] xl:h-[calc(100dvh-9.5rem)]">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <h1 className="flex min-h-10 items-center text-xl font-semibold">Machine plan</h1>
        {jobs.length > 0 && <PlanFilters f={filters} total={jobs.length} />}
        <div className="ml-auto flex min-h-10 flex-wrap items-center gap-2">
          <a href="/api/v1/plan-file" className={headerBtnCls} title="Download the plan as Excel"><Download size={16} aria-hidden />Download</a>
          {manage && <Link href="/planning/import" className={headerBtnCls} title="Upload a plan from Excel"><FileSpreadsheet size={16} aria-hidden />Upload</Link>}
          {manage && <Button size="sm" onClick={() => show("suggest")}><Wand2 size={16} aria-hidden />Suggest plan</Button>}
        </div>
      </div>
      {!panel && <div className="empty:hidden" aria-live="polite"><Flash error={note.error} /></div>}
      <div className="-mb-4 empty:hidden">{news}</div>

      {/* Machines across need only a narrow column each, so the board takes what its machines need and the list gets the rest. */}
      <div style={{ "--board": `clamp(38rem, ${7 + ctx.machines.length * 11}rem, 66vw)` } as CSSProperties}
        className={cn("grid min-h-0 flex-1 gap-4", jobs.length === 0 ? "grid-rows-[auto_minmax(0,1fr)]" : cn("lg:grid-rows-[minmax(0,1fr)]", vertical
          ? "lg:grid-cols-[minmax(20rem,1fr)_minmax(0,var(--board))]"
          : "lg:grid-cols-[19rem_minmax(0,1fr)] xl:grid-cols-[23rem_minmax(0,1fr)] 2xl:grid-cols-[26rem_minmax(0,1fr)]"))}>
        <JobList noBom={data.noBom} free={free} materials={materials} jobs={jobs} found={filters.found} filtering={filters.filtering} cust={filters.cust} onClear={filters.clear} today={filters.today} weekOk={filters.weekOk} ctx={ctx} poWeeks={poWeeks} stock={stock} demandLink={demandLink} manage={manage} picked={picked} qty={qty} what={what} busy={busy} onPick={pick} onQty={setQty} onWhat={(w, q) => { setWhat(w); if (q) setQty(String(q)); }} onPlace={(_, s) => { setPreview(null); place(s.machineId, s.start); }} onPreview={setPreview} />

        <Card className="flex min-h-0 min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => step(-1)} aria-label="Earlier" title="Earlier" className={cn(headerBtnCls, "px-2.5")}><ChevronLeft size={18} aria-hidden /></button>
              <button type="button" onClick={() => moveTo(today)} className={headerBtnCls}>Today</button>
              <button type="button" onClick={() => step(1)} aria-label="Later" title="Later" className={cn(headerBtnCls, "px-2.5")}><ChevronRight size={18} aria-hidden /></button>
              <DayJump value={inSight.a} onPick={moveTo} label="Go to a date" className={headerBtnCls}>{fmtDay(dayStart(inSight.a))}{inSight.b !== inSight.a && ` to ${fmtDay(dayStart(inSight.b))}`}</DayJump>
            </div>
            <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Board layout" className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
              {([["across", "Machines across", Columns3], ["down", "Machines down", Rows3]] as const).map(([k, label, Icon]) => (
                <button key={k} type="button" aria-pressed={orient === k} onClick={() => saveOrient(k)} title={label} aria-label={label}
                  className={cn("flex cursor-pointer items-center rounded-md px-2.5 py-1.5 text-sm font-medium text-ink-2", orient === k && "bg-surface font-semibold text-ink shadow-sm")}><Icon size={18} aria-hidden /></button>
              ))}
            </div>
            <nav aria-label="Time shown" className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
              {(Object.keys(VIEWS) as PlanView[]).map((v) => <Link key={v} href={go(from, v)} scroll={false} aria-current={v === view ? "page" : undefined} className={cn("rounded-md px-3 py-1.5 text-sm font-medium text-ink-2", v === view && "bg-surface font-semibold text-ink shadow-sm")}>{VIEWS[v].label}</Link>)}
            </nav>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
            <p className="text-ink-2">
              {ahead.length} job{ahead.length === 1 ? "" : "s"} on the plan, {fmtDuration(changes.reduce((a, r) => a + r.setupMin, 0))} of mould changes ahead
              {late > 0 && <>, <b className="font-semibold text-danger-ink">{late} late</b></>}
              {noMaterial > 0 && <>, <b className="font-semibold text-danger-ink">{noMaterial} without enough material</b></>}
              {onDelivery > 0 && <>, <b className="font-semibold text-warn-ink">{onDelivery} waiting for a delivery</b></>}
              {clashes.size > 0 && <>, <b className="font-semibold text-danger-ink">{clashes.size} with the mould in two places</b></>}
            </p>
            {manage && <div className="flex flex-wrap gap-1">
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => act(closeGapsAction, undefined, () => closeGaps(ctx))}>Close gaps</Button>
              <Button variant="ghost" size="sm" onClick={() => show("block")}><Wrench size={16} aria-hidden />Block a machine</Button>
              <Button variant="ghost" size="sm" onClick={() => show("change")}><Timer size={16} aria-hidden />Mould change: {fmtDuration(ctx.changeMin)} · OEE {Math.round((ctx.oee ?? 0.85) * 100)}%</Button>
            </div>}
          </div>

          {job && part && manage && <p role="status" className="truncate rounded-[10px] bg-primary-soft px-3 py-2 text-sm text-primary-ink">{away
            ? `That spot is ${fmtMoment(preview.start)} to ${fmtMoment(preview.end)}. Scroll the board to see it.`
            : stopped(shortFor(job.fgItemId, Number(qty) || 0, free, materials)) ? `${part.code} can’t be planned in this quantity: there isn’t enough material.`
            : `Tap a time on a machine to plan ${part.code} there${ready ? `, from ${fmtDay(ready)} on, once its material is in` : ""}. Faded machines are too small.`}</p>}

          <div ref={scroller} onScroll={look}
            onWheel={(e) => { const el = e.currentTarget; if (!vertical && Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollHeight <= el.clientHeight + 1) el.scrollLeft += e.deltaY; }} // a plain mouse wheel moves through time too
            className="relative min-h-0 flex-1 overflow-auto max-lg:max-h-[70dvh] rounded-[10px] border border-line" tabIndex={0} role="region" aria-label="Machine timeline">
            {vertical ? (
              <div style={{ minWidth: `calc(4.5rem + ${Math.max(1, ctx.machines.length) * 7}rem)` }}>
                <div className="sticky top-0 z-30 flex border-b border-line bg-surface">
                  <div className="sticky left-0 z-10 w-[4.5rem] flex-none border-r border-line bg-surface" />
                  {ctx.machines.map((m) => (
                    <div key={m.id} className={cn("min-w-[7rem] flex-1 border-l border-line px-2.5 py-1.5 first:border-l-0", part && !canRunOn(m, part) && "opacity-35")}>
                      <span className="text-sm font-semibold">{m.code}</span> <span className="text-xs text-ink-3">{m.tonnage ?? "?"} T</span>
                    </div>
                  ))}
                </div>
                <div className="flex" style={{ height: days * pxDay }}>
                  <div className="sticky left-0 z-20 w-[4.5rem] flex-none border-r border-line bg-surface">
                    <div className="relative h-full">
                      {dayMarks.map((d) => (
                        <span key={d} style={{ top: `${pct(d)}%` }} className={cn("absolute inset-x-0 border-t border-border-strong px-1.5 pt-0.5 text-[12px] font-semibold leading-tight", plantDay(d) === today ? "text-primary-ink" : "text-ink")}>
                          {view === "month" ? fmtDay(d).split(" ").slice(1).join(" ") : fmtDay(d)}
                        </span>
                      ))}
                      {tick < 24 && ticks.filter((t) => (t - t0) % DAY !== 0).map((t) => <span key={t} style={{ top: `${pct(t)}%` }} className="absolute right-1.5 -translate-y-1/2 text-xs tabular-nums text-ink-3">{fmtTime(t)}</span>)}
                    </div>
                  </div>
                  {ctx.machines.map((m) => lane(m))}
                </div>
              </div>
            ) : (
              <div className="flex min-h-full flex-col" style={{ width: `calc(${days * pxDay}px + 6rem)` }}>
                <div className="sticky top-0 z-30 flex border-b border-line bg-surface">
                  <div className="sticky left-0 z-10 w-24 flex-none border-r border-line bg-surface" />
                  <div className="relative h-12 flex-1">
                    {dayMarks.map((d) => (
                      <span key={d} style={{ left: `${pct(d)}%`, width: `${100 / days}%` }} className={cn("absolute top-0 h-full truncate border-l border-line px-1.5 pt-1 text-[13px] font-semibold first:border-l-0", plantDay(d) === today ? "text-primary-ink" : "text-ink")}>
                        {view === "month" ? fmtDay(d).split(" ").slice(1).join(" ") : fmtDay(d)}
                      </span>
                    ))}
                    {tick < 24 && ticks.map((t) => <span key={t} style={{ left: `${pct(t)}%` }} className="absolute bottom-0.5 px-1.5 text-xs tabular-nums text-ink-3">{fmtTime(t)}</span>)}
                  </div>
                </div>
                {ctx.machines.map((m) => lane(m))}
              </div>
            )}
          </div>
          {ctx.machines.length === 0 && <p className="text-sm text-ink-3">There are no machines yet. Add them under Moulds &amp; Machines, Machines.</p>}
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2" aria-label="What the colours mean">
            {([["waiting", "Not started"], ["running", "Running now"], ["late", "Finishes late"], ["blocked", "Maintenance or trial"], ["done", "Finished"], ["notDone", "Not done"]] as const).map(([k, t]) => <li key={k} className="flex items-center gap-1.5"><span aria-hidden className={cn("size-3.5 rounded border", STYLE[k])} />{t}</li>)}
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3.5 w-5 rounded border border-border-strong text-ink-2" style={{ background: HATCH }} />Mould change</li>
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3.5 w-0.5 bg-danger" />Now</li>
            <li className="flex items-center gap-1.5"><TriangleAlert size={13} aria-hidden />Late or not enough material</li>
            <li className="flex items-center gap-1.5"><Truck size={13} aria-hidden />Waits for a delivery</li>
          </ul>
        </Card>
      </div>

      {open && <RunPanel key={open.id} needs={needs.get(open.id)} {...panelProps} run={open} outcome={outcomes[open.id]} manage={manage} demandLink={demandLink} cover={open.fgItemId ? covers.get(open.fgItemId) : undefined} late={lateBy(open)} clash={clashes.get(open.id)} poWeeks={open.fgItemId ? poWeeks[open.fgItemId] ?? [] : []} />}
      {panel === "suggest" && <SuggestPanel {...panelProps} data={data} />}
      {panel === "block" && <BlockPanel {...panelProps} />}
      {panel === "change" && <ChangeTimePanel {...panelProps} />}
    </div>
  );
}

function Bar({ run, ctx, lines, box, vertical, pxDay, t0, late, clash, short, waits, outcome, machine, faded, draggable, onOpen, onGrab }: {
  run: PlanRun; ctx: PlanContext; lines?: PlanPoWeek[]; box: CSSProperties; vertical: boolean; pxDay: number; t0: number; late: boolean; clash: boolean; short: boolean; waits: boolean; outcome?: JobOutcome; machine: string; faded: boolean; draggable: boolean; onOpen: () => void; onGrab: (x: number) => void;
}) {
  const part = run.fgItemId ? ctx.parts[run.fgItemId] : undefined;
  const name = run.kind === "JOB" ? part?.code ?? "Job" : run.kind === "PM" ? "Maintenance" : "Trial";
  const kind = outcome?.result === "NOT_DONE" ? "notDone" : run.end <= ctx.now ? "done" : run.kind !== "JOB" ? "blocked" : late || clash ? "late" : run.start < ctx.now && outcome?.started ? "running" : "waiting";
  const shown = run.end - Math.max(run.start, t0), setup = Math.max(0, run.start + run.setupMin * MIN - Math.max(run.start, t0));
  const room = vertical ? ((shown - setup) / DAY) * pxDay : Infinity; // height left for text under the mould change
  const amount = run.qty ? `${run.qty.toLocaleString("en-IN")} pcs` : run.note;
  const what = `${name}${run.qty ? ` ${run.qty.toLocaleString("en-IN")} pcs` : ""}`;
  const who = lines ? `, for ${lines[0].customer}, ${poName(lines[0])}${lines.length > 1 ? ` and ${lines.length - 1} more deliver${lines.length === 2 ? "y" : "ies"}` : ""}` : run.forStock ? ", for stock" : "";
  const about = `${machine}, ${fmtMoment(run.start)} to ${fmtMoment(run.end)}${run.setupMin ? `, mould change ${fmtDuration(run.setupMin)}` : ""}${late ? ", finishes late" : ""}${clash ? ", mould in two places" : ""}${short ? ", not enough material" : waits ? ", waits for a delivery" : ""}${outcome ? `, ${outcome.made.toLocaleString("en-IN")} made` : ""}${kind === "notDone" ? ", not done" : run.kind === "JOB" && run.start < ctx.now && run.end > ctx.now && !outcome?.started ? ", not started yet" : ""}${who}`;
  return (
    <button type="button" title={`${what}, ${about}`} aria-label={`${what}, ${about}`} onClick={onOpen}
      onPointerDown={(e) => { if (draggable && e.button === 0 && e.pointerType !== "touch") { e.preventDefault(); e.currentTarget.focus(); onGrab(vertical ? e.clientY : e.clientX); } }}
      style={box}
      className={cn("absolute flex select-none overflow-clip rounded-md border text-left focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-focus", vertical ? "inset-x-1.5 min-h-1 flex-col" : "inset-y-1.5 min-w-1", STYLE[kind], draggable ? "cursor-grab" : "cursor-pointer", faded && "opacity-40")}>
      {setup > 0 && <span aria-hidden className={cn("flex-none", vertical ? "w-full" : "h-full")} style={{ [vertical ? "height" : "width"]: `${(setup / shown) * 100}%`, background: HATCH }} />}
      {room >= 15 && <span className={cn("@container min-w-0 flex-1 leading-tight", room >= 24 && "py-1")}>
        {/* the name stays in sight while a long job is scrolled through; a short one has its quantity on the same line */}
        <span className={cn("sticky block", vertical ? "top-9" : "left-24 w-fit max-w-full")}>
          <span className="hidden items-center gap-1 px-1.5 text-[13px] font-semibold @min-[2.75rem]:flex">{(late || clash || short) && <TriangleAlert size={13} aria-hidden className="flex-none" />}{waits && !short && <Truck size={13} aria-hidden className="flex-none" />}<span className="truncate">{name}{room < 40 && <span className="text-xs font-normal"> {amount}</span>}</span></span>
          {room >= 40 && <span className="hidden truncate px-1.5 text-xs @min-[2.75rem]:block">{amount}</span>}
        </span>
      </span>}
    </button>
  );
}

/** Where a suggested machine would put the part: dashed, with the mould change hatched. Only a preview; nothing is planned. */
function Preview({ spot, code, span, vertical, hidden }: { spot: Spot; code: string; span: (a: number, b: number) => CSSProperties; vertical: boolean; hidden: boolean }) {
  const setup = Math.min(1, (spot.setupMin * MIN) / Math.max(1, spot.end - spot.start));
  if (hidden) return null;
  return (
    <span aria-hidden style={span(spot.start, spot.end)} className={cn("pointer-events-none absolute z-20 flex overflow-hidden rounded-md border-2 border-dashed bg-primary-soft/80", vertical ? "inset-x-1 min-h-6 flex-col" : "inset-y-1", spot.late ? "border-danger" : "border-primary")}>
      {setup > 0 && <span className={cn("flex-none", vertical ? "w-full" : "h-full")} style={{ [vertical ? "height" : "width"]: `${setup * 100}%`, background: HATCH }} />}
      <span className="min-w-0 flex-1 truncate px-1.5 py-1 text-[13px] font-semibold text-primary-ink">{code}<span className="block text-xs font-normal">{fmtTime(spot.start)} to {fmtTime(spot.end)}{spot.late ? ", late" : ""}</span></span>
    </span>
  );
}

function Ghost({ drag, run, span, vertical }: { drag: Drag; run?: PlanRun; span: (a: number, b: number) => CSSProperties; vertical: boolean }) {
  if (!run) return null;
  return (
    <span aria-hidden style={span(drag.start, drag.start + run.end - run.start)} className={cn("pointer-events-none absolute z-20 rounded-md border-2 border-dashed border-primary bg-primary-soft/70", vertical ? "inset-x-1" : "inset-y-1")}>
      <span className="absolute left-1 top-1 whitespace-nowrap rounded bg-primary px-1.5 py-0.5 text-xs font-semibold text-on-primary">{fmtTime(drag.start)}</span>
    </span>
  );
}

import { DAY, dueEnd, MIN } from "./plant-time";

// The machine plan, as pure functions shared by the Planning screen, the Excel check and the server (services/planning.ts).
//
// A machine runs jobs one after another, day and night, every day of the year. There are no shifts or day slots:
//   job time = mould change + quantity x time per part
// Both come from the mould on that machine (Moulds & Machines, Run times) when it has a time there, else from the mould's own figures.
// The mould change (taking the old mould out and fitting the new one) is 0 when the machine already has that mould. Running another
// colour on the same mould only needs a purge. Times are ms since the epoch; durations are minutes.

/** Share of the time a press really makes parts at its standard cycle: run times are standard, the plan allows for stops. */
export const PLAN_OEE = 0.85;
/** Cleaning the barrel when the next job on the same mould is another colour. */
export const PURGE_MIN = 15;

export type RunKind = "JOB" | "PM" | "TRIAL";
export interface PlanMachine { id: string; code: string; tonnage: number | null }
export interface PlanPart {
  fgItemId: string; code: string; name: string; mouldId: string; mould: string; minTonnage: number | null;
  secPerPart: number | null;      // the mould's own seconds per part, for machines with no time of their own; null without a cycle time
  changeMin: number | null;       // this mould's own change time; null = the plant's default
  times?: Record<string, MachineTime>; // by machine id: how fast the mould runs on that machine
  homeMachineId: string | null;   // where the mould usually runs
  colourKey: string; colour: string;
}
export interface MachineTime { secPerPart: number; changeMin: number | null }
export interface PlanRun {
  id: string; machineId: string; kind: RunKind; start: number; end: number;
  setupMin: number;               // mould change or purge at the start of the run, inside start..end
  qty: number | null; fgItemId: string | null; mouldId: string | null; demandLineId: string | null; note: string;
  runNo?: number;                 // shown as RUN-42; none until the run is saved
  forStock?: boolean;             // made for stock: no order gets its parts
  oeePct?: number | null;         // the OEE the planner allows for on this job; null = the plant's (`PlanContext.oee`)
  idle?: boolean;                 // its time has come but nobody started it and nothing is booked: it still has every part to make
}
export interface PlanContext {
  now: number; changeMin: number; machines: PlanMachine[]; parts: Record<string, PlanPart>; runs: PlanRun[];
  oee?: number; // the plant's planning OEE as a share (0.85); left out, PLAN_OEE
  ready?: Record<string, number>; // jobs that wait for a delivery: the day after it. Nothing moves them up to before that (lib/plan-materials.ts)
}

export const secPerPart = (cavities: number, cycleSec: number | null) => (cycleSec && cycleSec > 0 && cavities > 0 ? cycleSec / cavities : null);
/**
 * Seconds to make one part of a BOM, as the BOM screens show it: its mould's own run time ("Default" on Moulds & Machines), which
 * is what the plan uses where the mould has no time of its own on a machine. `Bom.secPerPart` is no longer read (Dec 2026: run times
 * belong to the mould and machine); the plan itself uses `secOn`.
 */
export const bomSecPerPart = (b: { mould: { cavities: number; idealCycleSec: unknown } }) =>
  secPerPart(b.mould.cavities, b.mould.idealCycleSec === null ? null : Number(b.mould.idealCycleSec));
/** Minutes of moulding for `qty` parts at an OEE (a share, the plant's 85% unless given). At least one minute. */
export const mouldingMin = (qty: number, sec: number, oee = PLAN_OEE) => Math.max(1, Math.ceil(Math.round((qty * sec) / oee * 1000) / 60_000));
/** The OEE a run is planned at, as a share: its own, else the plant's. */
export const oeeOf = (r: Pick<PlanRun, "oeePct">, ctx: Pick<PlanContext, "oee">) => (r.oeePct ? r.oeePct / 100 : ctx.oee ?? PLAN_OEE);
/** The parts the machine time of `qty` good parts at an OEE would make at full speed, beyond `qty`: what the allowance leaves room for. */
export const extraParts = (qty: number, oee: number) => Math.max(0, Math.ceil(Math.round((qty / oee) * 1000) / 1000) - qty);
export const machineFits = (m: PlanMachine, p: Pick<PlanPart, "minTonnage">) => !p.minTonnage || (m.tonnage ?? 0) >= p.minTonnage;
/** Seconds per part on a machine: its own run time, else the mould's. Without a machine, the mould's. */
export const secOn = (p: Pick<PlanPart, "secPerPart" | "times">, machineId?: string | null): number | null =>
  (machineId ? p.times?.[machineId]?.secPerPart : undefined) ?? p.secPerPart;
/** The mould change on a machine: its own setup, else the mould's change time; null = the plant's default. */
export const changeOn = (p: Pick<PlanPart, "changeMin" | "times">, machineId?: string | null): number | null =>
  (machineId ? p.times?.[machineId]?.changeMin : undefined) ?? p.changeMin;
/** The quickest the part is made anywhere, for estimates before a machine is picked. */
export const fastestSec = (p: Pick<PlanPart, "secPerPart" | "times">): number | null => {
  const all = [p.secPerPart, ...Object.values(p.times ?? {}).map((t) => t.secPerPart)].filter((n): n is number => !!n && n > 0);
  return all.length ? Math.min(...all) : null;
};
/** The machine is big enough and the plan knows how long the part takes there. */
export const canRunOn = (m: PlanMachine, p: PlanPart) => machineFits(m, p) && !!secOn(p, m.id);
/** A job that has begun stays where it is; maintenance and trials are fixed to their time. Everything else can shift. */
export const isPinned = (r: Pick<PlanRun, "kind" | "start">, now: number) => r.kind !== "JOB" || r.start < now;
/** The earliest a job can be planned: the next five minutes on the clock. */
export const soonest = (now: number) => Math.ceil(now / (5 * MIN)) * 5 * MIN;

/** Time to get the machine ready for `next` after `prev` (the last run that had a mould in). */
export function setupBetween(prev: PlanRun | null, next: Pick<PlanRun, "mouldId" | "fgItemId"> & { machineId?: string }, ctx: Pick<PlanContext, "changeMin" | "parts">): number {
  const part = next.fgItemId ? ctx.parts[next.fgItemId] : undefined;
  if (!prev || !prev.mouldId || prev.mouldId !== next.mouldId) return (part ? changeOn(part, next.machineId) : null) ?? ctx.changeMin;
  const before = prev.fgItemId ? ctx.parts[prev.fgItemId] : undefined;
  return before && part && before.colourKey !== part.colourKey ? PURGE_MIN : 0;
}

/** Parts a run still has to make: all of them until moulding starts (or while nobody has started it), then in step with the time left. */
export function partsLeft(r: PlanRun, now: number): number {
  if (r.idle) return r.end <= now ? 0 : r.qty ?? 0;
  const begin = Math.min(r.start + r.setupMin * MIN, r.end - 1);
  return !r.qty || r.end <= now ? 0 : now <= begin ? r.qty : Math.round((r.qty * (r.end - now)) / (r.end - begin));
}

/** The run whose mould is in the machine just before `at`. */
function mouldBefore(runs: PlanRun[], at: number, self?: string): PlanRun | null {
  let best: PlanRun | null = null;
  for (const r of runs) if (r.id !== self && r.mouldId && r.start < at && (!best || r.start > best.start)) best = r;
  return best;
}

/** Moulding minutes of a run: from its quantity when we can, else the length it has. */
function workMin(r: PlanRun, ctx: Pick<PlanContext, "parts" | "oee">): number {
  const part = r.fgItemId ? ctx.parts[r.fgItemId] : undefined;
  const sec = part ? secOn(part, r.machineId) : null;
  return r.qty && sec ? mouldingMin(r.qty, sec, oeeOf(r, ctx)) : Math.max(1, (r.end - r.start) / MIN - r.setupMin);
}

/**
 * Lays one machine's runs out again after a change. `wanted` is when each movable run should start at the earliest; a run never starts
 * before the one ahead of it ends, before now, before its material is in, or on top of a pinned run. Mould changes are worked out afresh from what runs before.
 */
function layOut(runs: PlanRun[], wanted: Map<string, number>, ctx: PlanContext): PlanRun[] {
  const placed = runs.filter((r) => isPinned(r, ctx.now));
  const pinned = [...placed].sort((a, b) => a.start - b.start);
  let cursor = soonest(ctx.now);
  for (const r of runs.filter((x) => !isPinned(x, ctx.now))) {
    const work = workMin(r, ctx);
    let start = Math.max(cursor, wanted.get(r.id) ?? r.start, ctx.ready?.[r.id] ?? 0);
    for (;;) {
      const setupMin = setupBetween(mouldBefore(placed, start + 1), r, ctx);
      const end = start + (setupMin + work) * MIN;
      const hit = pinned.find((p) => p.start < end && p.end > start);
      if (hit) { start = hit.end; continue; }
      placed.push({ ...r, start, end, setupMin });
      cursor = end;
      break;
    }
  }
  return placed.sort((a, b) => a.start - b.start);
}

/** Jobs that follow one another without a gap stay together: each is anchored to where its block begins. */
function anchors(runs: PlanRun[]): Map<string, number> {
  const out = new Map<string, number>();
  let block = 0, end = -Infinity;
  for (const r of [...runs].sort((a, b) => a.start - b.start)) {
    if (r.start - end > MIN) block = r.start;
    out.set(r.id, block);
    end = Math.max(end, r.end);
  }
  return out;
}

const onMachine = (ctx: PlanContext, id: string) => ctx.runs.filter((r) => r.machineId === id).sort((a, b) => a.start - b.start);
const withMachine = (ctx: PlanContext, id: string, runs: PlanRun[]): PlanContext => ({ ...ctx, runs: [...ctx.runs.filter((r) => r.machineId !== id), ...runs] });

/** Puts a run on its machine at `run.start`; jobs planned after that time move back as far as needed. */
export function insertRun(ctx: PlanContext, added: PlanRun): PlanContext {
  const run = added.kind === "JOB" ? { ...added, start: Math.max(added.start, soonest(ctx.now)) } : added;
  const cur = onMachine(ctx, run.machineId);
  const wanted = anchors(cur);
  if (isPinned(run, ctx.now)) return withMachine(ctx, run.machineId, layOut([...cur, run], wanted, ctx));
  wanted.set(run.id, run.start);
  const i = cur.findIndex((r) => r.start >= run.start);
  return withMachine(ctx, run.machineId, layOut(i < 0 ? [...cur, run] : [...cur.slice(0, i), run, ...cur.slice(i)], wanted, ctx));
}
/** Takes runs off; the jobs that followed straight after move up. */
export function removeRuns(ctx: PlanContext, ids: Set<string>): PlanContext {
  let out = ctx;
  for (const m of new Set(ctx.runs.filter((r) => ids.has(r.id)).map((r) => r.machineId))) {
    const cur = onMachine(ctx, m);
    out = withMachine(out, m, layOut(cur.filter((r) => !ids.has(r.id)), anchors(cur), ctx));
  }
  return out;
}
/** Puts a run somewhere else, at the time asked for: whether its material is in by then is for the caller to check. */
export function moveRun(ctx: PlanContext, id: string, machineId: string, start: number): PlanContext {
  const run = ctx.runs.find((r) => r.id === id);
  if (!run) return ctx;
  const rest = removeRuns(ctx, new Set([id]));
  return insertRun({ ...rest, ready: { ...rest.ready, [id]: 0 } }, { ...run, machineId, start });
}
/** Changes what a run makes. One that has started keeps its start and gets a new end. */
export function changeQty(ctx: PlanContext, id: string, qty: number): PlanContext {
  const run = ctx.runs.find((r) => r.id === id);
  if (!run) return ctx;
  const cur = onMachine(ctx, run.machineId);
  const next = { ...run, qty };
  if (isPinned(run, ctx.now)) next.end = Math.max(ctx.now, run.start + (run.setupMin + workMin(next, ctx)) * MIN);
  return withMachine(ctx, run.machineId, layOut(cur.map((r) => (r.id === id ? next : r)), anchors(cur), ctx));
}
/**
 * A run stops now: finished, or given up. The jobs behind it move up. One that never started keeps no time at all (and its mould
 * was never in); it stays in the list so it can be told apart from a job taken off the plan.
 */
export function endRun(ctx: PlanContext, id: string): PlanContext {
  const run = ctx.runs.find((r) => r.id === id);
  if (!run || run.end <= ctx.now) return ctx;
  if (run.start >= ctx.now) {
    const rest = removeRuns(ctx, new Set([id]));
    return { ...rest, runs: [...rest.runs, { ...run, start: ctx.now, end: ctx.now, setupMin: 0, mouldId: null }] };
  }
  const cur = onMachine(ctx, run.machineId), next = { ...run, end: ctx.now, setupMin: Math.min(run.setupMin, Math.floor((ctx.now - run.start) / MIN)) };
  return withMachine(ctx, run.machineId, layOut(cur.map((r) => (r.id === id ? next : r)), anchors(cur), ctx));
}
/** A run that has started needs until `end`. Jobs behind it wait, also the ones the clock says have begun: the machine was still busy. */
export function extendRun(ctx: PlanContext, id: string, end: number): PlanContext {
  const run = ctx.runs.find((r) => r.id === id);
  if (!run) return ctx;
  const cur = onMachine(ctx, run.machineId);
  const runs = cur.map((r) => (r.id === id ? { ...run, end } : r.kind === "JOB" && r.start > run.start && r.end > ctx.now && r.start < ctx.now ? { ...r, start: end, end: end + r.end - r.start } : r));
  return withMachine(ctx, run.machineId, layOut(runs, anchors(runs), ctx));
}
/** Moves every job on these machines up as early as it can go, in the same order. */
export function closeGaps(ctx: PlanContext, machineIds = ctx.machines.map((m) => m.id)): PlanContext {
  let out = ctx;
  for (const m of machineIds) { const cur = onMachine(out, m); out = withMachine(out, m, layOut(cur, new Map(cur.map((r) => [r.id, ctx.now])), ctx)); }
  return out;
}
/** What the length of a job is worked out from: run times, mould change time and OEE. */
export type PlanRates = Pick<PlanContext, "parts" | "changeMin" | "oee">;
/**
 * Gives the jobs nobody has started, though their time has come (`idle`), the length the new figures say. They keep their planned start.
 * One the figures don't change is left alone: the planner may have given it more time. One whose new time would be over already needs all
 * of it from now, and one that now runs into something else on the machine waits for it.
 */
function relength(runs: PlanRun[], ctx: PlanContext, was: PlanRates): PlanRun[] {
  const fixed = runs.filter((r) => isPinned(r, ctx.now) && !r.idle), out: PlanRun[] = [];
  let grown = -Infinity; // the end of a job made longer here
  for (const r of runs) {
    if (!r.idle || !isPinned(r, ctx.now)) { out.push(r); continue; }
    const before = mouldBefore(runs, r.start, r.id), setupMin = setupBetween(before, r, ctx);
    const min = setupMin + workMin(r, ctx), changed = min !== setupBetween(before, r, was) + workMin(r, was);
    let next = r;
    if (changed) {
      const end = r.start + min * MIN;
      next = { ...r, setupMin, end: end > ctx.now ? end : soonest(ctx.now) + min * MIN };
    }
    const hits = next.start < grown || (changed && fixed.some((f) => f.start < next.end && f.end > next.start && !(f.start < r.end && f.end > r.start)));
    if (hits) next = { ...next, start: soonest(ctx.now), end: soonest(ctx.now) + (next.end - next.start) }; // laid out again behind them
    else if (changed) grown = Math.max(grown, next.end);
    out.push(next);
  }
  return out;
}
/** Works the plan out again after a run time, mould change time or the OEE was edited; `was` is what they were before. */
export function recalculate(ctx: PlanContext, was: PlanRates): PlanContext {
  let out = ctx;
  for (const m of new Set(ctx.runs.map((r) => r.machineId))) { const cur = onMachine(out, m); out = withMachine(out, m, layOut(relength(cur, ctx, was), anchors(cur), ctx)); }
  return out;
}

// ── Finding a place for a job ──

export interface Spot { machineId: string; start: number; end: number; setupMin: number; late: boolean; home: boolean }

/** The free places for a job on one machine that disturb nothing: after each run, or from `ready` (now, or when its material is in), where it fits before the next one. */
function spotsOn(ctx: PlanContext, m: PlanMachine, part: PlanPart, qty: number, due: number | null, ready: number): Spot[] {
  const sec = secOn(part, m.id);
  if (!sec || !machineFits(m, part)) return [];
  const runs = onMachine(ctx, m.id), work = mouldingMin(qty, sec, ctx.oee ?? PLAN_OEE);
  const elsewhere = ctx.runs.filter((r) => r.mouldId === part.mouldId && r.machineId !== m.id && r.end > ctx.now);
  const from = Math.max(soonest(ctx.now), ready);
  const starts = new Set([from, ...runs.map((r) => r.end), ...elsewhere.map((r) => r.end)].filter((t) => t >= from));
  const me = { mouldId: part.mouldId, fgItemId: part.fgItemId, machineId: m.id };
  const out: Spot[] = [];
  for (const start of [...starts].sort((a, b) => a - b)) {
    if (runs.some((r) => r.start <= start && r.end > start)) continue;
    const setupMin = setupBetween(mouldBefore(runs, start + 1), me, ctx);
    const end = start + (setupMin + work) * MIN;
    const next = runs.find((r) => r.start >= start);
    if (next) {
      // The job behind may now need a (longer) mould change of its own.
      const extra = next.kind === "JOB" ? Math.max(0, setupBetween({ ...next, ...me, kind: "JOB" }, next, ctx) - next.setupMin) : 0;
      if (end + extra * MIN > next.start) continue;
      if (extra > 0) continue; // never split two jobs that share a mould
    }
    if (elsewhere.some((r) => r.start < end && r.end > start)) continue; // the mould is on another machine then
    out.push({ machineId: m.id, start, end, setupMin, late: due !== null && end > due, home: part.homeMachineId === m.id });
  }
  return out;
}

type Order = (size: Map<string, number>) => (a: Spot, b: Spot) => number;
/** On time first, then the earliest finish, so a free machine is used before a job queues. Then the mould's usual machine, then the smallest that fits. */
const soonestDone: Order = (size) => (a, b) =>
  Number(a.late) - Number(b.late) || a.end - b.end || Number(b.home) - Number(a.home) || a.setupMin - b.setupMin || (size.get(a.machineId) ?? 0) - (size.get(b.machineId) ?? 0);
/** Keeps to a mould's usual machine and to few changes while the job is still on time. Leaves the big machines free for the parts that need them. */
const usualMachine: Order = (size) => (a, b) =>
  Number(a.late) - Number(b.late) || (a.late ? a.end - b.end : a.setupMin - b.setupMin || Number(b.home) - Number(a.home) || a.end - b.end)
  || Number(b.home) - Number(a.home) || (size.get(a.machineId) ?? 0) - (size.get(b.machineId) ?? 0);

/** The best place on each machine that can take the job, best first. `ready`: not before then, its material isn't in yet. */
export function bestSpots(ctx: PlanContext, part: PlanPart, qty: number, dueDay: string | null, ready = 0, order: Order = soonestDone): Spot[] {
  const cmp = order(new Map(ctx.machines.map((m) => [m.id, m.tonnage ?? 0])));
  const due = dueDay ? dueEnd(dueDay) : null;
  return ctx.machines.flatMap((m) => spotsOn(ctx, m, part, qty, due, ready).sort(cmp).slice(0, 1)).sort(cmp);
}

export type ReadyAt = (job: JobToPlan, runs: PlanRun[]) => number | null;
export interface JobToPlan { fgItemId: string; qty: number; due: string | null; demandLineId: string | null }
export interface Suggestion extends JobToPlan { spot: Spot | null; reason: string }

/**
 * A plan for the jobs not on a machine yet: earliest due first, each where it is done soonest, so free machines are used. Nothing already
 * planned is moved. When that makes more jobs late (small jobs took the big machines), jobs keep to their usual machines instead.
 * `readyAt` says when a job's material is in, given the plan so far; null when it never is.
 */
export function suggestPlan(ctx: PlanContext, jobs: JobToPlan[], readyAt?: ReadyAt): { suggestions: Suggestion[]; ctx: PlanContext } {
  const late = (p: { suggestions: Suggestion[] }) => p.suggestions.filter((s) => s.spot?.late).length;
  const wide = planIn(soonestDone, ctx, jobs, readyAt);
  if (late(wide) === 0) return wide;
  const usual = planIn(usualMachine, ctx, jobs, readyAt);
  return late(usual) < late(wide) ? usual : wide;
}
function planIn(order: Order, ctx: PlanContext, jobs: JobToPlan[], readyAt?: ReadyAt): { suggestions: Suggestion[]; ctx: PlanContext } {
  let cur = ctx;
  const suggestions: Suggestion[] = [];
  [...jobs].sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.fgItemId.localeCompare(b.fgItemId)).forEach((j, i) => {
    const part = ctx.parts[j.fgItemId];
    const ready = readyAt ? readyAt(j, cur.runs) : 0;
    const spot = part && ready !== null ? bestSpots(cur, part, j.qty, j.due, ready, order)[0] ?? null : null;
    if (!spot || !part) {
      suggestions.push({ ...j, spot: null, reason: ready === null ? "Not enough material." : !part ? "No BOM, so no mould to plan." : whyNot(part, ctx.machines) });
      return;
    }
    cur = { ...cur, runs: [...cur.runs, { id: `new:s${i}`, machineId: spot.machineId, kind: "JOB", start: spot.start, end: spot.end, setupMin: spot.setupMin, qty: j.qty, fgItemId: j.fgItemId, mouldId: part.mouldId, demandLineId: j.demandLineId, note: "" }] };
    suggestions.push({ ...j, spot, reason: "" });
  });
  return { suggestions, ctx: cur };
}
export const whyNot = (part: PlanPart, machines: PlanMachine[]) =>
  !fastestSec(part) ? `${part.mould} has no cycle time. Add it under Moulds & Machines.`
    : !machines.some((m) => machineFits(m, part)) ? `No machine is big enough. ${part.mould} needs at least ${part.minTonnage} T.`
    : !machines.some((m) => canRunOn(m, part)) ? `${part.mould} has no run time on a machine big enough for it. Add one under Moulds & Machines.` : "No free place found.";
/** Why a part can't go on this machine, or null. */
export const whyNotOn = (part: PlanPart, m: PlanMachine): string | null =>
  !machineFits(m, part) ? `${m.code} is ${m.tonnage ?? "?"} T. ${part.mould} needs at least ${part.minTonnage} T.`
    : !fastestSec(part) ? `${part.mould} has no cycle time. Add it under Moulds & Machines.`
    : !secOn(part, m.id) ? `${part.mould} has no run time on ${m.code}. Add it under Moulds & Machines.` : null;

// ── Reading a plan ──

/** Runs whose mould is planned on two machines at the same time, with the machine it clashes with. */
export function mouldClashes(ctx: Pick<PlanContext, "runs" | "machines" | "now">): Map<string, string> {
  const out = new Map<string, string>(), code = new Map(ctx.machines.map((m) => [m.id, m.code]));
  const by = new Map<string, PlanRun[]>();
  for (const r of ctx.runs) if (r.kind === "JOB" && r.mouldId && r.end > ctx.now) by.set(r.mouldId, [...(by.get(r.mouldId) ?? []), r]);
  for (const list of by.values()) for (const a of list) {
    const b = list.find((x) => x.machineId !== a.machineId && x.start < a.end && x.end > a.start);
    if (b) out.set(a.id, code.get(b.machineId) ?? "another machine");
  }
  return out;
}

/** Parts a run makes between two moments (it makes none while the mould is being changed). */
export function qtyBetween(r: { start: number; end: number; setupMin: number; qty: number | null }, from: number, to: number): number {
  const begin = Math.min(r.start + r.setupMin * MIN, r.end);
  const overlap = Math.min(r.end, to) - Math.max(begin, from);
  return !r.qty || overlap <= 0 ? 0 : Math.round((r.qty * overlap) / Math.max(r.end - begin, 1));
}
/** A run's parts by plant day, from `from` on. The days add up to what it makes in that time. */
export function qtyByDay(r: { start: number; end: number; setupMin: number; qty: number | null }, from: number, dayOf: (ms: number) => string, startOf: (day: string) => number): { day: string; qty: number }[] {
  const out: { day: string; qty: number }[] = [];
  for (let t = Math.max(r.start, from); t < r.end; ) {
    const day = dayOf(t), next = startOf(day) + DAY;
    const qty = qtyBetween(r, from, next) - qtyBetween(r, from, t);
    if (qty > 0) out.push({ day, qty });
    t = next;
  }
  return out;
}

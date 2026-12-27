import { needsFor, type BomSpec } from "./bom-need";
import { partsLeft, type PlanRun } from "./machine-plan";
import { fmtDate, fmtDay } from "./plant-time";

// Can a job be made with what is in the stores or on its way? Pure: the board, Suggest plan and the Excel check show it, and the server decides with it.
//
// A job may only be planned when its raw material and bought-out parts are there by the time it starts: usable stock, or an order the
// supplier has accepted with a delivery date, which counts from the day after that date. What the other jobs on the plan take is left
// for them. An order that isn't accepted, or whose date has passed without the goods, doesn't count. Packing and regrind are only pointed out.

/** What was asked for a job: the parts it covers, the job's quantity then, and what the store has given so far, by material. */
export interface AskedFor { parts: number; jobQty: number; given: Record<string, number> }
/** Material on its way: an accepted order (`po`), or goods already here that QC or the store still has to deal with (no `po`). Usable from `at`. */
export interface Incoming { qty: number; at: number; po: { id: string; number: string; supplier: string; due: string } | null }
/** An order that doesn't count, and why. `asked`: the planner asked for it and the store hasn't ordered it; `po` is then the request's number. */
export interface NotCounted { id?: string; po: string; supplier: string; qty: number; why: "asked" | "approval" | "unsent" | "sent" | "late"; due: string | null }
export interface PlanMaterials { stock: Record<string, number>; incoming: Record<string, Incoming[]>; waiting: Record<string, NotCounted[]>; boms: Record<string, BomSpec>; asked: Record<string, AskedFor>; /** Parts that material was asked for or ordered for, by part. */ buying?: Record<string, number> }
/** A material there isn't enough of. `have`: free for this job when it starts. `stops`: the job can't be planned without it. `from`: when there is enough, if it is coming. */
export interface Short { itemId: string; code: string; name: string; uom: string; need: number; have: number; stops: boolean; from: number | null; orders: NotCounted[] }
/** A delivery a job can't start without. */
export interface Wait extends Incoming { itemId: string; code: string; name: string; uom: string }
export interface JobNeeds { short: Short[]; waits: Wait[] }
type Job = Pick<PlanRun, "id" | "kind" | "start" | "end" | "setupMin" | "qty" | "fgItemId" | "machineId" | "idle">;
/** Every material's stock, deliveries (+) and takes by planned jobs (-), each at its time. */
export type Free = Map<string, { at: number; d: number }[]>;

const STOPS = new Set(["RESIN", "MASTERBATCH", "BOP"]);
/** "Whenever it has all come in", for a job that has no start yet. */
const EVER = 8e15;
const r2 = (x: number) => Math.round(x * 100) / 100;
const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 2 });

type Take = { line: BomSpec["lines"][number]; qty: number }[];
const seen = new WeakMap<PlanMaterials, WeakMap<Job, { now: number; take: Take }>>(); // the same runs are asked about again and again
/** What a job still has to take from the stores. Material already handed over for it has left the stock, so it isn't counted again. */
function toTake(run: Job, mat: PlanMaterials, now: number): Take {
  const known = seen.get(mat) ?? seen.set(mat, new WeakMap()).get(mat)!, hit = known.get(run);
  if (hit?.now === now) return hit.take;
  const bom = run.fgItemId ? mat.boms[run.fgItemId] : undefined, asked = mat.asked[run.id];
  let take: Take = [];
  if (bom && run.kind === "JOB" && run.qty && run.end > now) {
    const parts = asked ? Math.max(0, asked.parts + run.qty - asked.jobQty) : partsLeft(run as PlanRun, now);
    take = needsFor(bom, parts).map(({ line, qty }) => ({ line, qty: Math.max(0, r2(qty - (asked?.given[line.itemId] ?? 0))) }));
  }
  known.set(run, { now, take });
  return take;
}
const book = (free: Free, needs: Take, at: number) => { for (const { line, qty } of needs) if (qty > 0) (free.get(line.itemId) ?? free.set(line.itemId, []).get(line.itemId)!).push({ at, d: -qty }); };

/** What can be taken at `at` without leaving a job that starts later short: the lowest the balance gets from then on. */
function freeAt(free: Free, itemId: string, at: number): number {
  const list = free.get(itemId) ?? [];
  let have = 0;
  for (const e of list) if (e.at <= at) have += e.d;
  let least = have;
  for (const e of list.filter((x) => x.at > at).sort((a, b) => a.at - b.at || b.d - a.d)) { have += e.d; least = Math.min(least, have); }
  return Math.max(0, r2(least));
}
/** The first moment `need` is free: now, or when a delivery is in. */
function freeFrom(free: Free, itemId: string, need: number, now: number): number | null {
  return [now, ...(free.get(itemId) ?? []).filter((e) => e.d > 0 && e.at > now).map((e) => e.at).sort((a, b) => a - b)].find((t) => freeAt(free, itemId, t) >= need) ?? null;
}
const toShort = (line: Take[number]["line"], need: number, have: number, from: number | null, mat: PlanMaterials): Short =>
  ({ itemId: line.itemId, code: line.code, name: line.name, uom: line.uom, need, have, stops: STOPS.has(line.kind), from, orders: mat.waiting[line.itemId] ?? [] });
const missing = (free: Free, needs: Take, at: number, mat: PlanMaterials): Short[] => needs.flatMap(({ line, qty }) => {
  const have = freeAt(free, line.itemId, at);
  return qty > have ? [toShort(line, qty, have, freeFrom(free, line.itemId, qty, at), mat)] : [];
});
export const stopped = (s: Short[] | undefined) => !!s?.some((x) => x.stops);

/** Stock and accepted deliveries, less what every job on the plan takes when it starts. */
export function freeStock(runs: Job[], mat: PlanMaterials, now: number): Free {
  const free: Free = new Map(Object.entries(mat.stock).map(([id, d]) => [id, [{ at: 0, d }]]));
  for (const [id, list] of Object.entries(mat.incoming)) free.set(id, [...(free.get(id) ?? []), ...list.map((x) => ({ at: x.at, d: x.qty }))]);
  for (const r of runs) book(free, toTake(r, mat, now), r.start);
  return free;
}

/** All of a material that is free once every accepted delivery is in and every planned job has its own. */
export const freeInAll = (free: Free, itemId: string) => freeAt(free, itemId, EVER);

/** What is missing to make `qty` more of a part, starting at `at`; without a start, once every accepted delivery is in. */
export const shortFor = (fgItemId: string, qty: number, free: Free, mat: PlanMaterials, at = EVER): Short[] =>
  mat.boms[fgItemId] ? missing(free, needsFor(mat.boms[fgItemId], qty), at, mat) : [];

const readyFor = (needs: Take, free: Free, now: number): number | null =>
  needs.filter((x) => STOPS.has(x.line.kind)).reduce<number | null>((t, { line, qty }) => { const f = t === null ? null : freeFrom(free, line.itemId, qty, now); return t === null || f === null ? null : Math.max(t, f); }, now);
/** The earliest a new job can start: now, the day after the last delivery it needs, or null when there isn't enough at all. */
export const readyAt = (fgItemId: string, qty: number, free: Free, mat: PlanMaterials, now: number): number | null =>
  mat.boms[fgItemId] ? readyFor(needsFor(mat.boms[fgItemId], qty), free, now) : now;
/** The same for a job as it would be on the plan, so what was already given for it counts. */
export const runReadyAt = (run: Job, free: Free, mat: PlanMaterials, now: number): number | null => readyFor(toTake(run, mat, now), free, now);

/** The most of `qty` that the raw material and bought-out parts are enough for. */
export function mostParts(fgItemId: string, qty: number, free: Free, mat: PlanMaterials, at = EVER): number {
  const ok = (q: number) => !stopped(shortFor(fgItemId, q, free, mat, at));
  if (ok(qty)) return qty;
  let lo = 0, hi = qty;
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (ok(mid)) lo = mid; else hi = mid; }
  return lo;
}

/** One material over every part still to plan: where the stock goes, what the planner has requested, and what is still to order. */
export interface MaterialTotal {
  itemId: string; code: string; name: string; uom: string;
  stock: number; coming: number;                  // in the stores, and on deliveries that count
  kept: number; jobs: string[];                   // what the jobs on the plan still take, and which jobs
  need: number;                                   // for all these parts together
  asked: number; requests: string[];              // on the planner's requests, not ordered by the store yet
  ordered: number;                                // on orders that don't count yet: not approved, sent or accepted, or late
  toOrder: number;                                // what none of that covers
}
/**
 * The raw materials and bought-out parts there isn't enough of for `want` (jobs not on the plan yet) taken together, one line each.
 * Parts share materials, so what each one is short of on its own doesn't add up to what has to be ordered.
 */
export function materialTotals(want: Job[], runs: Job[], mat: PlanMaterials, now: number): MaterialTotal[] {
  const add = (jobs: Job[]) => {
    const by = new Map<string, { line: Take[number]["line"]; qty: number; jobs: string[] }>();
    for (const j of jobs) for (const { line, qty } of toTake(j, mat, now)) {
      if (!STOPS.has(line.kind) || qty <= 0) continue;
      const t = by.get(line.itemId) ?? by.set(line.itemId, { line, qty: 0, jobs: [] }).get(line.itemId)!;
      t.qty = r2(t.qty + qty);
      if (!t.jobs.includes(j.id)) t.jobs.push(j.id);
    }
    return by;
  };
  const needs = add(want), kept = add(runs), sum = (xs: { qty: number }[]) => r2(xs.reduce((a, x) => a + x.qty, 0));
  return [...needs.values()].flatMap(({ line, qty: need }): MaterialTotal[] => {
    const stock = mat.stock[line.itemId] ?? 0, coming = sum(mat.incoming[line.itemId] ?? []), k = kept.get(line.itemId), not = mat.waiting[line.itemId] ?? [], ask = not.filter((o) => o.why === "asked");
    const missing = r2(need + (k?.qty ?? 0) - stock - coming);
    if (missing <= 0) return [];
    const asked = sum(ask), ordered = sum(not.filter((o) => o.why !== "asked"));
    return [{ itemId: line.itemId, code: line.code, name: line.name, uom: line.uom, stock, coming, kept: k?.qty ?? 0, jobs: k?.jobs ?? [], need, asked, requests: [...new Set(ask.map((o) => o.po))], ordered, toOrder: Math.max(0, r2(missing - asked - ordered)) }];
  }).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
}

/**
 * For every job on the plan: what it is short of, and the deliveries it waits for. First to start, first served, from stock and then
 * from the deliveries in the order they come. One that comes after the job starts is too late for it.
 */
export function planNeeds(runs: Job[], mat: PlanMaterials, now: number): Map<string, JobNeeds> {
  const left = new Map<string, Incoming[]>(), out = new Map<string, JobNeeds>();
  const supply = (id: string) => left.get(id) ?? left.set(id, [{ qty: mat.stock[id] ?? 0, at: 0, po: null }, ...[...(mat.incoming[id] ?? [])].sort((a, b) => a.at - b.at).map((x) => ({ ...x }))]).get(id)!;
  for (const r of [...runs].sort((a, b) => a.start - b.start)) {
    const needs: JobNeeds = { short: [], waits: [] };
    for (const { line, qty } of toTake(r, mat, now)) {
      let need = qty, have = 0, last = 0;
      for (const s of supply(line.itemId)) {
        const got = Math.min(need, s.qty);
        if (got <= 0) continue;
        s.qty = r2(s.qty - got); need = r2(need - got); last = s.at;
        if (s.at > r.start) continue;
        have += got;
        if (s.at > now && STOPS.has(line.kind)) needs.waits.push({ ...s, qty: got, itemId: line.itemId, code: line.code, name: line.name, uom: line.uom });
      }
      if (r2(have) < qty) needs.short.push(toShort(line, qty, r2(have), need > 0 ? null : last, mat));
    }
    if (needs.short.length || needs.waits.length) out.set(r.id, needs);
  }
  return out;
}
/** When each job's last delivery is in. The plan never moves a job up to before that. */
export const readyTimes = (runs: Job[], mat: PlanMaterials, now: number): Record<string, number> =>
  Object.fromEntries([...planNeeds(runs, mat, now)].flatMap(([id, x]) => (x.waits.length ? [[id, Math.max(...x.waits.map((w) => w.at))]] : [])));

/** What is missing for these jobs at their start, in this order, once every other job on the plan has its material. One that can't be made takes nothing. */
export function newShorts(runs: Job[], ids: string[], mat: PlanMaterials, now: number): Map<string, Short[]> {
  const mine = new Set(ids), byId = new Map(runs.map((r) => [r.id, r])), out = new Map<string, Short[]>();
  const free = freeStock(runs.filter((r) => !mine.has(r.id)), mat, now);
  for (const id of ids) {
    const run = byId.get(id);
    if (!run) continue;
    const needs = toTake(run, mat, now), s = missing(free, needs, Math.max(run.start, now), mat);
    if (s.length) out.set(id, s);
    if (!stopped(s)) book(free, needs, run.start);
  }
  return out;
}

/** When jobs are taken off and planned again, which new job each old one lives on in: same part, same machine if there is one, else the first to start. */
export function carryTo(gone: { id: string; machineId: string; fgItemId: string | null }[], added: { id: string; machineId: string; fgItemId: string | null; start: number }[]): Map<string, string> {
  const free = [...added].sort((a, b) => a.start - b.start), out = new Map<string, string>();
  for (const g of gone) {
    const same = free.filter((a) => a.fgItemId === g.fgItemId), to = same.find((a) => a.machineId === g.machineId) ?? same[0];
    if (!to) continue;
    free.splice(free.indexOf(to), 1);
    out.set(g.id, to.id);
  }
  return out;
}
/** The same materials, with what was given for jobs taken off counted for the jobs that take their place. */
export function carried(mat: PlanMaterials, gone: Job[], added: Job[]): PlanMaterials {
  const to = carryTo(gone.filter((g) => mat.asked[g.id]), added);
  return to.size ? { ...mat, asked: { ...mat.asked, ...Object.fromEntries([...to].map(([was, now]) => [now, mat.asked[was]])) } } : mat;
}

// ── In words ──

const WHY: Record<NotCounted["why"], (due: string | null) => string> = {
  asked: () => "not ordered by the store yet", approval: () => "waiting for approval", unsent: () => "not sent to the supplier yet", sent: () => "not accepted by the supplier yet",
  late: (due) => (due ? `overdue, was due ${fmtDate(due)}` : "accepted without a delivery date"),
};
/** "PO-7 (Supplier A) is not accepted by the supplier yet" */
export const orderText = (o: NotCounted) => `${o.supplier ? `${o.po} (${o.supplier})` : `request ${o.po}`} is ${WHY[o.why](o.due)}`;
/** "RM-6 on PO-7 from Supplier A, due 3 Jan" */
export const waitText = (w: Wait) => (w.po ? `${w.code} on ${w.po.number} from ${w.po.supplier}, due ${fmtDate(w.po.due)}` : `${w.code}, which is here but not checked and stored yet`);
/** "BOP-8 Metal Clip: needs 2,600 NOS, 800 free" */
export const shortText = (s: Short) => `${s.code} ${s.name}: needs ${n(s.need)} ${s.uom}, ${s.have ? n(s.have) : "none"} free${s.from ? `, enough from ${fmtDay(s.from)}` : s.orders.length ? `; ${s.orders.map(orderText).join(", ")}` : ""}`;
/** When everything a job is short of has come in; null when some of it isn't coming. */
export const allFrom = (s: Short[]) => s.filter((x) => x.stops).reduce<number | null>((t, x) => (t === null || x.from === null ? null : Math.max(t, x.from)), 0);
/** Why a job can't be planned, as one message. */
export function stopText(what: string, s: Short[], most: number) {
  const list = s.filter((x) => x.stops), from = allFrom(s);
  if (list.length && from) return `The material for ${what} isn't in by then. ${list.map(shortText).join(". ")}. It can start from ${fmtDay(from)}.`;
  return `Not enough material for ${what}. ${list.map(shortText).join(". ")}. ${most > 0 ? `There is enough for ${n(most)}.` : list.some((x) => x.orders.length) ? "An order counts once the supplier has accepted it with a delivery date." : "Ask for it first. It counts once the supplier has accepted the order with a delivery date."}`;
}

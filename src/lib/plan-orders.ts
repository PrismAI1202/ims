import { partsLeft, type PlanContext, type PlanRun } from "./machine-plan";
import { dueEnd, plantDay } from "./plant-time";

// Which customer deliveries each job on the machine plan is for. One rule, used by the server (what is left to plan) and the board:
//   1. stock goes to the deliveries due first, because it can be sent now;
//   2. a job picked for a delivery fills what that delivery still needs;
//   3. whatever the jobs have left, in the order they run, goes to the deliveries due first, unless the job is made for stock.
// Only parts still to be made count. What a job has already made is stock once production is booked and QC has passed it.

/** One delivery date of a customer PO that isn't fully sent. `open` is ordered less sent. Lists are in due date order. */
export interface OpenDelivery { id: string; open: number }
export interface JobParts { id: string; demandLineId: string | null; qty: number; forStock?: boolean }
export interface Covered<D> { delivery: D; stock: number; jobs: { id: string; qty: number }[]; left: number }
export interface Cover<D> { lines: Covered<D>[]; spare: Map<string, number> }

/** Shares stock and the jobs' parts over a part's deliveries. `jobs` are in the order they run; `spare` is what a job makes beyond every order. */
export function coverOrders<D extends OpenDelivery>(deliveries: D[], stock: number, jobs: JobParts[]): Cover<D> {
  const lines = deliveries.map((delivery): Covered<D> => ({ delivery, stock: 0, jobs: [], left: delivery.open }));
  const spare = new Map(jobs.map((j) => [j.id, j.qty]));
  const give = (l: Covered<D>, j: JobParts) => {
    const qty = Math.min(l.left, spare.get(j.id)!);
    if (qty <= 0) return;
    l.left -= qty;
    spare.set(j.id, spare.get(j.id)! - qty);
    const had = l.jobs.find((x) => x.id === j.id);
    if (had) had.qty += qty; else l.jobs.push({ id: j.id, qty });
  };
  let have = Math.max(0, stock);
  for (const l of lines) { l.stock = Math.min(l.left, have); l.left -= l.stock; have -= l.stock; }
  for (const j of jobs) { const own = lines.find((l) => l.delivery.id === j.demandLineId); if (own) give(own, j); }
  for (const j of jobs) if (!j.forStock) for (const l of lines) give(l, j);
  const order = new Map(jobs.map((j, i) => [j.id, i]));
  for (const l of lines) l.jobs.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return { lines, spare };
}

/** The jobs of one part that still have parts to make, in the order they run. */
export const jobsOf = (runs: PlanRun[], fgItemId: string, now: number): JobParts[] =>
  runs.filter((r) => r.kind === "JOB" && r.fgItemId === fgItemId && r.end > now).sort((a, b) => a.start - b.start)
    .map((r) => ({ id: r.id, demandLineId: r.demandLineId, qty: partsLeft(r, now), forStock: r.forStock }));

/** What the plan covers for one part, with `extra` as a job that isn't on the plan yet. */
export const coverPart = <D extends OpenDelivery>(ctx: Pick<PlanContext, "runs" | "now">, fgItemId: string, deliveries: D[] = [], stock = 0, extra?: JobParts) =>
  coverOrders(deliveries, stock, [...jobsOf(ctx.runs, fgItemId, ctx.now), ...(extra ? [extra] : [])]);

/** One delivery as one job sees it: ordered = sent + stock + earlier + mine + left, and `left` = later + unplanned. */
export interface DeliveryShare<D> { delivery: D; stock: number; earlier: number; mine: number; left: number; later: number; unplanned: number }
/** A customer PO the job makes parts for. `left` is for the whole PO (this part), after this job. */
export interface OrderShare<D> { poKey: string; shares: DeliveryShare<D>[]; left: number; later: number; unplanned: number }

const sum = (xs: { qty: number }[]) => xs.reduce((a, x) => a + x.qty, 0);

/** The POs and deliveries one job is for, due first. `jobs` gives the running order. */
export function ordersOf<D extends OpenDelivery & { poKey: string }>(cover: Cover<D>, jobId: string): OrderShare<D>[] {
  const order = new Map([...cover.spare.keys()].map((id, i) => [id, i])), me = order.get(jobId) ?? Infinity;
  const share = (l: Covered<D>): DeliveryShare<D> => {
    const of = (want: (i: number) => boolean) => sum(l.jobs.filter((j) => want(order.get(j.id)!)));
    const later = of((i) => i > me), unplanned = Math.ceil(l.left);
    return { delivery: l.delivery, stock: l.stock, earlier: of((i) => i < me), mine: of((i) => i === me), left: later + unplanned, later, unplanned };
  };
  const byPo = new Map<string, OrderShare<D>>();
  for (const s of cover.lines.map(share)) {
    const key = s.delivery.poKey;
    let po = byPo.get(key);
    if (!po) byPo.set(key, (po = { poKey: key, shares: [], left: 0, later: 0, unplanned: 0 }));
    po.left += s.left; po.later += s.later; po.unplanned += s.unplanned;
    if (s.mine > 0) po.shares.push(s);
  }
  return [...byPo.values()].filter((p) => p.shares.length > 0);
}

/** How one delivery comes out of a plan. `overdue` was due before today, so no plan can change it; `unplanned` still has parts no job makes. */
export type Fate = "ok" | "late" | "overdue" | "unplanned";
export interface DeliveryFate<D> { partId: string; delivery: D; fate: Fate; jobs: string[]; end: number | null; left: number } // `end`: when its last job finishes, null while parts are unplanned; `left`: parts no job makes

/** Every delivery stock can't cover, and how the plan in `ctx` leaves it. The same deliveries whatever the plan is, so two plans can be compared. */
export function deliveryFates<D extends OpenDelivery & { due: string }>(ctx: Pick<PlanContext, "runs" | "now">, deliveries: Record<string, D[]>, stock: Record<string, number>): DeliveryFate<D>[] {
  const end = new Map(ctx.runs.map((r) => [r.id, r.end])), today = plantDay(ctx.now);
  return Object.entries(deliveries).flatMap(([id, list]) => coverPart(ctx, id, list, stock[id]).lines.filter((l) => l.delivery.open > l.stock).map((l) => {
    const done = l.left > 0 ? null : Math.max(...l.jobs.map((j) => end.get(j.id)!));
    const fate: Fate = l.delivery.due < today ? "overdue" : done === null ? "unplanned" : done > dueEnd(l.delivery.due) ? "late" : "ok";
    return { partId: id, delivery: l.delivery, fate, jobs: l.jobs.map((j) => j.id), end: done, left: Math.ceil(l.left) };
  }));
}

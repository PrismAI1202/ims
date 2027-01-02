import { qtyBetween, type PlanRun } from "./machine-plan";
import { DAY, dayStart, HOUR, MIN, plantDay } from "./plant-time";

// What production sees of the machine plan: each job, how many parts are made, and whether it is done. Pure; the loader is
// server/services/job-run.ts.

export type JobResult = "DONE" | "NOT_DONE";
export type JobStatus = "over" | "behind" | "running" | "notStarted" | "waiting" | "done" | "notDone";
export const STATUS: Record<JobStatus, { label: string; tone: "danger" | "warn" | "ok" | "info" | "neutral"; rank: number }> = {
  behind: { label: "Behind", tone: "warn", rank: 0 }, running: { label: "Running", tone: "info", rank: 1 }, over: { label: "Needs an answer", tone: "danger", rank: 2 },
  notStarted: { label: "Not started", tone: "warn", rank: 3 }, waiting: { label: "Waiting", tone: "neutral", rank: 4 }, notDone: { label: "Not done", tone: "danger", rank: 5 }, done: { label: "Done", tone: "ok", rank: 6 },
};

/** How far back the past jobs go: parts can still be added to them, and they are asked about until someone says if they are done. */
export const PAST_DAYS = 7;

export interface MadeBooking { planSlotId: string | null; machineId: string; fgItemId: string; at: number; good: number }
type Run = Pick<PlanRun, "id" | "machineId" | "fgItemId" | "start" | "end">;

/**
 * Good parts made for each run. A booking names its job; one that doesn't goes to the last job for that part that had started on that
 * machine, up to a day after it ended.
 */
export function madeByRun(runs: Run[], bookings: MadeBooking[]): Map<string, number> {
  const out = new Map(runs.map((r) => [r.id, 0]));
  for (const b of bookings) {
    const id = b.planSlotId ?? runs.filter((r) => r.machineId === b.machineId && r.fgItemId === b.fgItemId && r.start <= b.at && b.at < r.end + DAY)
      .reduce<Run | null>((a, r) => (!a || r.start > a.start ? r : a), null)?.id;
    if (id && out.has(id)) out.set(id, out.get(id)! + b.good);
  }
  return out;
}

/** Whether a job is on its machine: someone pressed Start, or parts are booked. A Start from before the job was moved to a later time doesn't count. */
export const hasStarted = (start: number, startedAt: number | null, made: number) => made > 0 || (startedAt !== null && startedAt >= start - MIN);

/** One material a job is moulded from: what the whole job needs, and what the store has given for it. */
export interface StartMaterial { code: string; name: string; uom: string; need: number; given: number }
/** Why a job can't start, or have parts booked, yet: the materials the store has given nothing of. Null when it can. */
export const notGivenText = (material: StartMaterial[], doing: "start" | "book" = "start"): string | null => {
  const none = material.filter((m) => m.given <= 0).map((m) => m.code);
  return none.length ? `The store hasn't given ${none.join(", ").replace(/, ([^,]+)$/, " and $1")} for this job yet. ${doing === "start" ? "It can start" : "Production can be booked"} once the material is given.` : null;
};

/**
 * A job runs once it has started, not just because its planned time has come. One nobody started stays "Not started" when its time has
 * passed too: there is nothing to answer yet. Only one that ran is asked about. Parts are booked once a shift, and a little under the plan
 * is normal: behind means a full shift's parts are missing.
 */
export function jobStatus(r: Pick<PlanRun, "start" | "end" | "setupMin" | "qty">, result: JobResult | null, made: number, now: number, shiftMin: number, startedAt: number | null = null): JobStatus {
  if (result) return result === "DONE" ? "done" : "notDone";
  if (r.end <= now) return r.qty && made >= r.qty ? "done" : hasStarted(r.start, startedAt, made) ? "over" : "notStarted";
  if (r.start > now) return "waiting";
  if (!hasStarted(r.start, startedAt, made)) return "notStarted";
  return made < qtyBetween(r, r.start, now - shiftMin * MIN) * 0.9 ? "behind" : "running";
}

/** The same job on the planner's side. Maintenance and trials have nothing to book, so once their time has passed they have just ended. */
export function planBadge(r: Pick<PlanRun, "kind" | "start" | "end" | "qty">, job: { result: JobResult | null; made: number; started: boolean } | undefined, now: number): Pick<(typeof STATUS)[JobStatus], "label" | "tone"> {
  if (job?.result) return job.result === "DONE" ? STATUS.done : STATUS.notDone;
  if (r.end <= now) return r.kind !== "JOB" ? { label: "Ended", tone: "neutral" } : r.qty && (job?.made ?? 0) >= r.qty ? STATUS.done : job?.started ? STATUS.over : STATUS.notStarted;
  if (r.start >= now) return STATUS.waiting;
  return r.kind === "JOB" && !job?.started ? STATUS.notStarted : { label: "Running now", tone: "info" };
}

export const RANGES = { past: "Last 7 days", today: "Today", tomorrow: "Tomorrow", week: "Next 7 days" } as const;
export type Range = keyof typeof RANGES;
export function rangeOf(range: Range, now: number): { from: number; to: number } {
  const today = dayStart(plantDay(now));
  return range === "past" ? { from: now - PAST_DAYS * DAY, to: now } : range === "today" ? { from: today, to: today + DAY } : range === "tomorrow" ? { from: today + DAY, to: today + 2 * DAY } : { from: today, to: today + 7 * DAY };
}
/** Jobs that run in these days, with the ones closed on them. The past has only jobs that have ended. */
export function inRange(r: { start: number; end: number; closedAt: number | null }, range: Range, now: number): boolean {
  const { from, to } = rangeOf(range, now);
  if (range === "past") return r.end > from && r.end <= now;
  return (range !== "tomorrow" && r.closedAt !== null && r.closedAt >= from && r.closedAt < to) || (r.start < to && r.end > from);
}

// ── By machine, then by day ──

export interface PlannedJob { id: string; machineId: string; machine: string; start: number; end: number; setupMin: number; qty: number; status: JobStatus }
/** One job on one day: the hours and parts that fall on it. `later` marks the days after today of a job that is running now. */
export interface DayJob<T> { job: T; from: number; to: number; parts: number; later: boolean }
export interface MachineJobs<T> { id: string; machine: string; jobs: number; now: T | null; /** Its time has come, but nobody has started it. */ due: T | null; next: T | null; behind: number; unanswered: number; days: { day: string; rows: DayJob<T>[] }[] }

/** The jobs of a range under their machine, then under each day they run on, in the order they run. The past goes back from today. */
export function byMachine<T extends PlannedJob>(jobs: T[], range: Range, now: number): MachineJobs<T>[] {
  const { from, to } = rangeOf(range, now), groups = new Map<string, MachineJobs<T>>();
  for (const job of [...jobs].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const g = groups.get(job.machineId) ?? groups.set(job.machineId, { id: job.machineId, machine: job.machine, jobs: 0, now: null, due: null, next: null, behind: 0, unanswered: 0, days: [] }).get(job.machineId)!;
    const add = (day: string, row: Omit<DayJob<T>, "job">) => {
      const d = g.days.find((x) => x.day === day) ?? g.days[g.days.push({ day, rows: [] }) - 1];
      d.rows.push({ job, ...row });
    };
    g.jobs++;
    if (job.status === "running" || job.status === "behind") g.now ??= job;
    if (job.status === "notStarted" && (!g.due || g.due.end <= now)) g.due = job; // the one due now, before one whose time has passed
    if (job.status === "waiting") g.next ??= job;
    if (job.status === "behind") g.behind++;
    if (job.status === "over") g.unanswered++;
    // a past job is one line, on the day it ended; so is one closed today that ran before
    if (range === "past" || job.end <= from || job.start === job.end) { add(plantDay(job.end), { from: job.start, to: job.end, parts: job.qty, later: false }); continue; }
    for (let t = dayStart(plantDay(Math.max(job.start, from))); t < Math.min(job.end, to); t += DAY) {
      const until = (x: number) => qtyBetween(job, job.start, x); // the days add up to the whole job
      add(plantDay(t), { from: Math.max(job.start, t), to: Math.min(job.end, t + DAY), parts: until(t + DAY) - until(t), later: job.start <= now && job.end > now && t > now });
    }
  }
  const turn = range === "past" ? -1 : 1;
  for (const g of groups.values()) g.days.sort((a, b) => turn * a.day.localeCompare(b.day));
  return [...groups.values()].sort((a, b) => a.machine.localeCompare(b.machine, "en", { numeric: true }));
}

/** The shift on the clock: A from 06:00, B from 14:00, C from 22:00. Only a first guess on the form. */
export function shiftAt(now: number): "A" | "B" | "C" {
  const h = Math.floor((now - dayStart(plantDay(now))) / HOUR);
  return h >= 6 && h < 14 ? "A" : h >= 14 && h < 22 ? "B" : "C";
}

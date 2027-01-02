import { describe, expect, it } from "vitest";
import { endRun, extendRun, type PlanContext, type PlanRun } from "./machine-plan";
import { planBadge, byMachine, inRange, jobStatus, madeByRun, shiftAt, type JobStatus, type PlannedJob } from "./production-day";
import { dayStart, HOUR, MIN } from "./plant-time";

const DAY0 = dayStart("2026-12-21"), NOW = DAY0 + 12 * HOUR;
const run = (id: string, from: number, to: number, o: Partial<PlanRun> = {}): PlanRun => ({
  id, machineId: "m1", kind: "JOB", start: DAY0 + from * HOUR, end: DAY0 + to * HOUR, setupMin: 0, qty: 1000, fgItemId: "a", mouldId: "ma", demandLineId: null, note: "", ...o,
});
const ctx = (runs: PlanRun[]): PlanContext => ({ now: NOW, changeMin: 60, machines: [{ id: "m1", code: "M-1", tonnage: 100 }], parts: {}, runs });
const at = (c: PlanContext, id: string) => { const r = c.runs.find((x) => x.id === id)!; return [(r.start - DAY0) / HOUR, (r.end - DAY0) / HOUR]; };

describe("madeByRun", () => {
  it("follows the job on the booking, else the last job for that part that had started there", () => {
    const runs = [run("1", 0, 6), run("2", 6, 14), run("3", 0, 14, { machineId: "m2" })];
    const b = (h: number, good: number, planSlotId: string | null = null) => ({ planSlotId, machineId: "m1", fgItemId: "a", at: DAY0 + h * HOUR, good });
    expect([...madeByRun(runs, [b(5, 100), b(7, 20), b(8, 3, "1"), b(60, 999)])]).toEqual([["1", 103], ["2", 20], ["3", 0]]);
  });
});

describe("jobStatus", () => {
  const r = run("1", 0, 24);
  it("is behind only when a full shift's parts are missing", () => {
    expect(jobStatus(r, null, 100, NOW, 480)).toBe("behind"); // 167 were due four hours in
    expect(jobStatus(r, null, 160, NOW, 480)).toBe("running");
  });
  it("runs only once it is started: Start pressed, or parts booked", () => {
    const j = run("1", 11, 24);
    expect(jobStatus(j, null, 0, NOW, 480)).toBe("notStarted");
    expect(jobStatus(j, null, 0, NOW, 480, j.start + 40 * 60_000)).toBe("running");
    expect(jobStatus(j, null, 5, NOW, 480)).toBe("running");
    expect(jobStatus(j, null, 0, NOW, 480, j.start - 5 * HOUR)).toBe("notStarted"); // started, then moved to a later time
  });
  it("asks for an answer once the time is over, and then shows it", () => {
    expect(jobStatus(run("1", 0, 11), null, 900, NOW, 480)).toBe("over");
    expect(jobStatus(run("1", 0, 11), null, 0, NOW, 480, DAY0)).toBe("over");
    expect(jobStatus(run("1", 0, 11), null, 0, NOW, 480)).toBe("notStarted"); // nobody started it: nothing to answer
    expect(jobStatus(run("1", 0, 11), null, 1000, NOW, 480)).toBe("done");
    expect(jobStatus(run("1", 0, 11), "DONE", 1000, NOW, 480)).toBe("done");
    expect(jobStatus(run("1", 13, 14), "NOT_DONE", 0, NOW, 480)).toBe("notDone");
    expect(jobStatus(run("1", 13, 14), null, 0, NOW, 480)).toBe("waiting");
  });
});

describe("inRange", () => {
  const j = (from: number, to: number, o = {}) => ({ ...run("x", from, to), closedAt: null, ...o });
  it("has every job that ended in the last seven days under the past, and one closed today under today", () => {
    expect([j(-40, -30), j(6, 11), j(6, 13), j(-300, -200)].map((x) => inRange(x, "past", NOW))).toEqual([true, true, false, false]);
    expect(inRange(j(-40, -30), "today", NOW)).toBe(false);
    expect(inRange(j(-40, -30, { closedAt: NOW - HOUR }), "today", NOW)).toBe(true);
    expect(inRange(j(30, 40), "tomorrow", NOW)).toBe(true);
  });
});

describe("byMachine", () => {
  const job = (id: string, from: number, to: number, status: JobStatus, o: Partial<PlannedJob> = {}): PlannedJob => {
    const { start, end } = run(id, from, to);
    return { id, machineId: "m1", machine: "M-1", start, end, setupMin: 0, qty: 1000, status, ...o };
  };
  it("lists several jobs a day in the order they run, under their machine", () => {
    const g = byMachine([job("c", 18, 22, "waiting"), job("a", 2, 10, "over"), job("b", 10, 18, "running"), job("z", 0, 5, "waiting", { machineId: "m10", machine: "M-10" }), job("y", 0, 5, "waiting", { machineId: "m2", machine: "M-2" })], "today", NOW);
    expect(g.map((m) => m.machine)).toEqual(["M-1", "M-2", "M-10"]);
    expect(g[0].days.map((d) => [d.day, d.rows.map((r) => r.job.id)])).toEqual([["2026-12-21", ["a", "b", "c"]]]);
    expect([g[0].jobs, g[0].now?.id, g[0].next?.id, g[0].unanswered]).toEqual([3, "b", "c", 1]);
  });
  it("shows a long job on each day it runs, with that day's hours and parts", () => {
    const [g] = byMachine([job("a", 12, 60, "running", { qty: 4801 })], "week", NOW);
    expect(g.days.map((d) => d.day)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"]);
    expect(g.days.flatMap((d) => d.rows).reduce((t, r) => t + r.parts, 0)).toBe(4801);
    expect(g.days.map((d) => d.rows[0].later)).toEqual([false, true, true]);
    expect((g.days[1].rows[0].to - g.days[1].rows[0].from) / HOUR).toBe(24);
    expect(g.jobs).toBe(1);
  });
  it("puts a past job on the day it ended, newest day first, and keeps one that never started", () => {
    const [g] = byMachine([job("a", -60, -30, "over"), job("b", -20, -2, "done"), job("n", 11, 11, "notDone")], "past", NOW);
    expect(g.days.map((d) => [d.day, d.rows.map((r) => r.job.id)])).toEqual([["2026-12-21", ["n"]], ["2026-12-20", ["b"]], ["2026-12-19", ["a"]]]);
  });
  it("keeps a job closed today that ran before today", () => {
    expect(byMachine([job("a", -60, -30, "done")], "today", NOW)[0].days[0].rows).toHaveLength(1);
  });
});

it("guesses the shift from the plant's clock", () => {
  expect([5, 6, 13, 14, 21, 22].map((h) => shiftAt(DAY0 + h * HOUR))).toEqual(["C", "A", "A", "B", "B", "C"]);
});

describe("endRun and extendRun", () => {
  it("frees the machine: the jobs behind move up", () => {
    const c = endRun(ctx([run("1", 6, 18), run("2", 18, 20), run("3", 30, 32)]), "1");
    expect(at(c, "1")).toEqual([6, 12]);
    expect(at(c, "2")).toEqual([12, 14]);
    expect(at(c, "3")).toEqual([30, 32]); // it had its own time
  });
  it("leaves no time and no mould behind for a job that never started", () => {
    const c = endRun(ctx([run("1", 14, 18, { mouldId: "mb" }), run("2", 18, 20)]), "1");
    expect(at(c, "1")).toEqual([12, 12]);
    expect(c.runs.find((r) => r.id === "1")!.mouldId).toBeNull();
    expect(at(c, "2")[0]).toBe(14);
  });
  it("makes the next job wait, also when the clock says it began", () => {
    const c = extendRun(ctx([run("1", 6, 11), run("2", 11, 13)]), "1", NOW + 3 * HOUR);
    expect(at(c, "1")).toEqual([6, 15]);
    expect(at(c, "2")).toEqual([15, 17]);
  });
  it("never counts more mould change than there was time for", () => {
    expect(endRun(ctx([run("1", 11.5, 18, { setupMin: 60 })]), "1").runs[0].setupMin).toBe((0.5 * HOUR) / MIN);
  });
});

describe("planBadge", () => {
  const at = (kind: "JOB" | "PM" | "TRIAL", start: number, end: number, job?: { result?: "DONE" | "NOT_DONE"; made?: number; started?: boolean }) =>
    planBadge({ kind, start, end, qty: kind === "JOB" ? 100 : null }, job && { result: null, made: 0, started: false, ...job }, 1000).label;
  it("agrees with Production: a job nobody started is not running", () => {
    expect([at("JOB", 2000, 3000), at("JOB", 0, 2000, {}), at("JOB", 0, 2000), at("JOB", 0, 2000, { started: true })]).toEqual(["Waiting", "Not started", "Not started", "Running now"]);
  });
  it("asks for an answer only on a job, once its time has passed with parts missing", () => {
    expect([at("JOB", 0, 900, { made: 40, started: true }), at("JOB", 0, 900), at("JOB", 0, 900, { made: 100 }), at("PM", 0, 900), at("TRIAL", 0, 900)]).toEqual(["Needs an answer", "Not started", "Done", "Ended", "Ended"]);
  });
  it("shows the answer once there is one, and maintenance as running by the clock", () => {
    expect([at("JOB", 0, 2000, { result: "NOT_DONE" }), at("JOB", 0, 900, { result: "DONE" }), at("PM", 0, 2000)]).toEqual(["Not done", "Done", "Running now"]);
  });
});

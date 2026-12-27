import { describe, expect, it } from "vitest";
import { bestSpots, canRunOn, changeQty, extraParts, oeeOf, fastestSec, whyNot, whyNotOn, closeGaps, insertRun, mouldClashes, mouldingMin, moveRun, qtyBetween, qtyByDay, recalculate, removeRuns, setupBetween, suggestPlan, type PlanContext, type PlanPart, type PlanRun } from "./machine-plan";
import { dayStart, DAY, fmtDuration, fromInput, HOUR, MIN, parseMoment, plantDay, toInput } from "./plant-time";

const NOW = dayStart("2026-12-21") + 8 * HOUR;
const part = (id: string, mould: string, o: Partial<PlanPart> = {}): PlanPart => ({
  fgItemId: id, code: id, name: id, mouldId: mould, mould, minTonnage: 50, secPerPart: 0.85, changeMin: null, homeMachineId: null, colourKey: "black", colour: "Black", ...o,
});
// 0.85 s per part at 85% efficiency = 1 s, so 3,600 parts take exactly one hour.
const base = (runs: PlanRun[] = []): PlanContext => ({
  now: NOW, changeMin: 60, machines: [{ id: "m1", code: "M-01", tonnage: 50 }, { id: "m2", code: "M-02", tonnage: 80 }],
  parts: { A: part("A", "X"), A2: part("A2", "X", { colourKey: "grey", colour: "Grey" }), B: part("B", "Y"), C: part("C", "Z", { minTonnage: 80 }), N: part("N", "W", { secPerPart: null }) }, runs,
});
const job = (id: string, p: string, startH: number, hours: number, o: Partial<PlanRun> = {}): PlanRun => ({
  id, machineId: "m1", kind: "JOB", start: NOW + startH * HOUR, end: 0, setupMin: 0, qty: hours * 3600, fgItemId: p, mouldId: base().parts[p].mouldId, demandLineId: null, note: "", ...o,
});
const at = (c: PlanContext, id: string) => { const r = c.runs.find((x) => x.id === id)!; return [(r.start - NOW) / HOUR, (r.end - NOW) / HOUR, r.setupMin]; };
const build = (...jobs: PlanRun[]) => jobs.reduce(insertRun, base());

describe("job time", () => {
  it("is mould change + quantity x time per part", () => {
    expect(mouldingMin(3600, 0.85)).toBe(60);
    expect(mouldingMin(1, 0.85)).toBe(1);
    expect(mouldingMin(100, 0.85)).toBe(2); // 100 seconds at 85%, up to the whole minute
    expect(mouldingMin(3600, 1, 0.5)).toBe(120); // at 50% OEE the hour's parts take two
    expect(extraParts(100, 0.85)).toBe(18); // the time of 118 parts at full speed
    expect(extraParts(100, 1)).toBe(0);
    expect(oeeOf({ oeePct: 70 }, { oee: 0.85 })).toBe(0.7);
    expect(oeeOf({ oeePct: null }, { oee: 0.9 })).toBe(0.9);
    expect(oeeOf({}, {})).toBe(0.85);
    expect(at(build(job("a", "A", 1, 3)), "a")).toEqual([1, 5, 60]);
  });
  it("needs no change for the same mould, a purge for another colour, and a mould's own time when it has one", () => {
    const a = job("a", "A", 0, 1), ctx = base();
    expect(setupBetween(a, { mouldId: "X", fgItemId: "A" }, ctx)).toBe(0);
    expect(setupBetween(a, { mouldId: "X", fgItemId: "A2" }, ctx)).toBe(15);
    expect(setupBetween(a, { mouldId: "Y", fgItemId: "B" }, ctx)).toBe(60);
    ctx.parts.B = part("B", "Y", { changeMin: 150 });
    expect(setupBetween(null, { mouldId: "Y", fgItemId: "B" }, ctx)).toBe(150);
  });
});

describe("run time on a machine", () => {
  // B on M-02: 0.425 s per part (twice as fast) and a 30-minute setup; on M-01 it keeps the mould's own time.
  const timed = () => { const c = base(); c.parts.B = part("B", "Y", { times: { m2: { secPerPart: 0.425, changeMin: 30 } } }); return c; };
  it("takes the machine's own time and setup, else the mould's", () => {
    const c = timed();
    const on2 = insertRun(c, job("b", "B", 1, 2, { machineId: "m2" }));
    expect(at(on2, "b")).toEqual([1, 2.5, 30]);  // 30 min setup + 1 h of moulding
    const on1 = insertRun(c, job("b", "B", 1, 2));
    expect(at(on1, "b")).toEqual([1, 4, 60]);    // 60 min plant change + 2 h
  });
  it("finds the faster machine first, and a mould with times only on some machines runs only there", () => {
    const c = timed();
    expect(bestSpots(c, c.parts.B, 7200, null)[0].machineId).toBe("m2");
    c.parts.N = part("N", "W", { secPerPart: null, times: { m2: { secPerPart: 1, changeMin: null } } });
    expect(canRunOn(c.machines[0], c.parts.N)).toBe(false);
    expect(canRunOn(c.machines[1], c.parts.N)).toBe(true);
    expect(fastestSec(c.parts.N)).toBe(1);
    expect(bestSpots(c, c.parts.N, 100, null).map((s) => s.machineId)).toEqual(["m2"]);
    expect(whyNotOn(c.parts.N, c.machines[0])).toMatch(/no run time on M-01/);
    expect(whyNot(base().parts.N, c.machines)).toMatch(/no cycle time/);
  });
});

describe("changing the plan", () => {
  it("queues a job dropped on another one behind it, and pushes later jobs back", () => {
    const c = build(job("a", "A", 1, 2), job("b", "B", 4, 1)); // a 1-4, b 4-6
    const d = insertRun(c, job("n", "A", 2, 2));               // straight after a, same mould
    expect(at(d, "n")).toEqual([4, 6, 0]);
    expect(at(d, "b")).toEqual([6, 8, 60]);
  });
  it("works the mould change out again when the job in front changes, and closes up behind a removed job", () => {
    const c = build(job("a", "A", 1, 2), job("b", "B", 4, 1), job("a2", "A", 6, 1)); // a 1-4, b 4-6, a2 6-8
    const d = removeRuns(c, new Set(["b"]));
    expect(at(d, "a2")).toEqual([4, 5, 0]); // no longer needs a change
  });
  it("keeps a gap the planner left", () => {
    const c = build(job("a", "A", 1, 1), job("b", "B", 10, 1));
    expect(at(removeRuns(c, new Set(["a"])), "b")).toEqual([10, 12, 60]);
    expect(at(changeQty(c, "a", 7200), "b")).toEqual([10, 12, 60]);
    expect(at(closeGaps(c), "b")[0]).toBeCloseTo(2, 3);
  });
  it("moves jobs to another machine and never touches what has started", () => {
    const started = job("s", "A", -2, 4, { end: NOW + 2 * HOUR });
    const c = insertRun(base([started]), job("b", "B", 0.5, 1));
    expect(at(c, "s")).toEqual([-2, 2, 0]);
    expect(at(c, "b")).toEqual([2, 4, 60]);
    const d = moveRun(c, "b", "m2", NOW + HOUR);
    expect(d.runs.find((r) => r.id === "b")!.machineId).toBe("m2");
    expect(at(d, "b")).toEqual([1, 3, 60]);
    expect(at(changeQty(c, "s", 5 * 3600), "b")).toEqual([3, 5, 60]); // a longer running job pushes the next
  });
  it("goes round maintenance", () => {
    const pm = { ...job("pm", "A", 3, 0), kind: "PM" as const, end: NOW + 5 * HOUR, mouldId: null, fgItemId: null, qty: null };
    const c = insertRun(insertRun(base(), pm), job("a", "A", 1, 4));
    expect(at(c, "pm").slice(0, 2)).toEqual([3, 5]);
    expect(at(c, "a")).toEqual([5, 10, 60]);
    expect(at(insertRun(build(job("a", "A", 2, 4)), pm), "a")[0]).toBe(5); // added later, the job moves
  });
  it("uses a new default change time for jobs that haven't started", () => {
    const c = build(job("a", "A", 1, 1), job("b", "B", 3, 1));
    const d = recalculate({ ...c, changeMin: 30 }, c);
    expect([at(d, "a"), at(d, "b")]).toEqual([[1, 2.5, 30], [2.5, 4, 30]]);
  });
});

describe("a job nobody started, when a run time changes", () => {
  const idle = (o: Partial<PlanRun> = {}) => job("i", "A", -2, 8, { setupMin: 60, end: NOW + 7 * HOUR, idle: true, ...o }); // planned -2 to 7: 1 h change, 8 h moulding
  const fast = (c: PlanContext, sec: number): PlanContext => ({ ...c, parts: { ...c.parts, A: part("A", "X", { secPerPart: sec }) } });
  it("gets its new length from its planned start, and the jobs behind move with it", () => {
    const c = insertRun(base([idle()]), job("b", "B", 1, 1));
    expect(at(c, "b")).toEqual([7, 9, 60]);
    const quick = recalculate(fast(c, 0.425), c), slow = recalculate(fast(c, 1.7), c);
    expect([at(quick, "i"), at(quick, "b")]).toEqual([[-2, 3, 60], [3, 5, 60]]);
    expect([at(slow, "i"), at(slow, "b")]).toEqual([[-2, 15, 60], [15, 17, 60]]);
  });
  it("still gets all its time when the new time would be over already", () => {
    const c = base([idle()]);
    expect(at(recalculate(fast(c, 0.0425), c), "i")).toEqual([-2, 1.4, 60]); // 1 h change and 24 min, from now
  });
  it("is left alone when it is running, or when the change isn't about it", () => {
    const running = base([idle({ idle: undefined })]), more = base([idle({ end: NOW + 12 * HOUR })]); // given more time by hand
    expect(at(recalculate(fast(running, 1.7), running), "i")).toEqual([-2, 7, 60]);
    expect(at(recalculate({ ...more, parts: { ...more.parts, B: part("B", "Y", { secPerPart: 5 }) } }, more), "i")).toEqual([-2, 12, 60]);
  });
  it("waits for maintenance it would now run into", () => {
    const pm = { ...job("pm", "A", 8, 0), kind: "PM" as const, end: NOW + 10 * HOUR, mouldId: null, fgItemId: null, qty: null };
    const c = base([idle(), pm]), d = recalculate(fast(c, 1.7), c);
    expect(at(d, "pm").slice(0, 2)).toEqual([8, 10]);
    expect(at(d, "i")).toEqual([10, 27, 60]);
  });
});

describe("finding a place", () => {
  it("offers only machines that are big enough, and joins a job on the same mould when that is on time", () => {
    const c = build(job("a", "A", 1, 2)); // a 1-4 on m1
    expect(bestSpots(c, c.parts.C, 3600, null).map((s) => s.machineId)).toEqual(["m2"]);
    const s = bestSpots(c, c.parts.A, 3600, "2026-12-22");
    expect(s[0]).toMatchObject({ machineId: "m1", setupMin: 0, late: false });
    expect((s[0].start - NOW) / HOUR).toBe(4);
  });
  it("never plans one mould on two machines at once, or squeezes into a gap that is too small", () => {
    const c = build(job("a", "A", 1, 2), job("b", "B", 5, 1)); // a 1-4, gap 4-5, b 5-7
    const s = bestSpots(c, c.parts.A, 2 * 3600, null);
    for (const x of s.filter((y) => y.machineId === "m2")) expect(x.start >= NOW + 4 * HOUR || x.end <= NOW + HOUR).toBe(true);
    expect(s.filter((x) => x.machineId === "m1").every((x) => x.start >= NOW + 7 * HOUR)).toBe(true);
  });
  it("starts a job no earlier than its material, and never moves a waiting one up to before it", () => {
    const c = base(), day = NOW + 24 * HOUR;
    expect(bestSpots(c, c.parts.A, 3600, null, day).every((s) => s.start === day)).toBe(true);
    const plan: PlanContext = { ...build(job("a", "A", 1, 2), job("b", "B", 30, 1), job("c", "A", 40, 1)), ready: { b: day } };
    const closed = closeGaps(plan);
    expect([at(closed, "a")[0], at(closed, "b")[0], at(closed, "c")[0]]).toEqual([0, 24, 26]);
    expect(at(removeRuns(closed, new Set(["a"])), "b")[0]).toBe(24);
    const s = suggestPlan(c, [{ fgItemId: "A", qty: 3600, due: null, demandLineId: null }, { fgItemId: "B", qty: 3600, due: null, demandLineId: null }], (j) => (j.fgItemId === "A" ? day : null)).suggestions;
    expect([s[0].spot?.start, s[1].spot, s[1].reason]).toEqual([day, null, "Not enough material."]);
  });
  it("suggests by due date, groups moulds, flags late jobs and says why a job can't be planned", () => {
    const { suggestions, ctx } = suggestPlan(base(), [
      { fgItemId: "A", qty: 3600, due: "2026-12-23", demandLineId: null }, { fgItemId: "A2", qty: 3600, due: "2026-12-24", demandLineId: null },
      { fgItemId: "B", qty: 3600, due: "2026-12-20", demandLineId: null }, { fgItemId: "N", qty: 5, due: null, demandLineId: null },
    ]);
    expect(suggestions.map((s) => [s.fgItemId, s.spot?.late, s.spot?.setupMin])).toEqual([["B", true, 60], ["A", false, 60], ["A2", false, 15], ["N", undefined, undefined]]);
    expect(suggestions[3].reason).toMatch(/no cycle time/);
    expect(mouldClashes(ctx).size).toBe(0);
    for (const a of ctx.runs) for (const b of ctx.runs) if (a !== b && a.machineId === b.machineId) expect(a.start >= b.end - 1 || b.start >= a.end - 1).toBe(true);
  });
  it("reports a mould on two machines at the same time", () => {
    const c = insertRun(build(job("a", "A", 1, 2)), job("b", "A", 1, 1, { machineId: "m2" }));
    expect([...mouldClashes(c)]).toEqual([["b", "M-01"], ["a", "M-02"]].sort((x) => (c.runs.findIndex((r) => r.id === x[0]) ? 1 : -1)));
  });
});

describe("what a run makes", () => {
  const r = { start: dayStart("2026-12-21") + 22 * HOUR, end: dayStart("2026-12-22") + 3 * HOUR, setupMin: 60, qty: 4000 };
  it("makes nothing during the mould change and splits over the plant's days", () => {
    expect(qtyBetween(r, r.start, r.start + HOUR)).toBe(0);
    expect(qtyBetween(r, 0, r.end + DAY)).toBe(4000);
    expect(qtyByDay(r, 0, plantDay, dayStart)).toEqual([{ day: "2026-12-21", qty: 1000 }, { day: "2026-12-22", qty: 3000 }]);
  });
});

describe("plant time", () => {
  it("reads dates day first, with or without a time", () => {
    expect(parseMoment("21/12/2026 8:30 PM")).toEqual({ ms: dayStart("2026-12-21") + 20.5 * HOUR, hasTime: true });
    expect(parseMoment("2026-12-21T08:00:00.000Z")).toEqual({ ms: dayStart("2026-12-21") + 8 * HOUR, hasTime: true });
    expect(parseMoment("21-12-2026")).toEqual({ ms: dayStart("2026-12-21"), hasTime: false });
    for (const bad of ["31/02/2026", "tomorrow", "21/12/2026 25:00", "21/12/2026 8"]) expect(parseMoment(bad)).toBeNull();
  });
  it("round-trips an input value and writes durations plainly", () => {
    expect(toInput(fromInput("2026-12-21T08:30")!)).toBe("2026-12-21T08:30");
    expect([45, 130, 120, 3000].map(fmtDuration)).toEqual(["45 min", "2 h 10 min", "2 h", "2 d 2 h"]);
    expect(MIN).toBe(60000);
  });
});

describe("suggestPlan and free machines", () => {
  const two = [{ fgItemId: "A", qty: 7200, due: "2026-12-30", demandLineId: null }, { fgItemId: "B", qty: 7200, due: "2026-12-30", demandLineId: null }];
  const home = { ...base().parts, A: part("A", "X", { homeMachineId: "m1" }), B: part("B", "Y", { homeMachineId: "m1" }) };
  it("two parts whose moulds share a usual machine run side by side when another machine is free", () => {
    const { suggestions } = suggestPlan({ ...base(), parts: home }, two);
    expect(suggestions.map((s) => [s.spot!.machineId, s.spot!.start])).toEqual([["m1", NOW], ["m2", NOW]]);
  });
  it("two parts of one mould still follow each other: there is only one mould", () => {
    const { suggestions } = suggestPlan(base(), [two[0], { ...two[1], fgItemId: "A2" }]);
    expect(suggestions[1].spot!.start).toBe(suggestions[0].spot!.end);
  });
  it("keeps small jobs off the big machine when that would make a big part late", () => {
    const { suggestions } = suggestPlan({ ...base(), parts: home }, [
      { fgItemId: "A", qty: 3600 * 10, due: "2026-12-30", demandLineId: null }, { fgItemId: "B", qty: 3600 * 24, due: "2026-12-30", demandLineId: null },
      { fgItemId: "C", qty: 3600 * 215, due: "2026-12-30", demandLineId: null },
    ]);
    expect(suggestions.map((s) => [s.fgItemId, s.spot!.machineId, s.spot!.late])).toEqual([["A", "m1", false], ["B", "m1", false], ["C", "m2", false]]);
  });
});

import { describe, expect, it } from "vitest";
import { leadKpis, leadMachines, type LeadJob } from "./lead-home";
import type { PlanRun } from "./machine-plan";
import { HOUR } from "./plant-time";

const NOW = Date.parse("2026-12-20T10:00:00Z"), at = (h: number) => NOW + h * HOUR;
const run = (id: string, machineId: string, from: number, to: number, o: Partial<PlanRun> = {}): PlanRun =>
  ({ id, machineId, kind: "JOB", start: at(from), end: at(to), setupMin: 0, qty: (to - from) * 100, fgItemId: "cap", mouldId: null, demandLineId: null, note: "", ...o });
const job = (id: string, start: number, o: Partial<LeadJob> = {}): LeadJob => ({ id, start: at(start), part: "Cap", po: "PO-1", state: "ask", short: 0, ...o });
const machines = ["M-01", "M-02", "M-03", "M-04"].map((code) => ({ id: code, code }));
const rows = (runs: PlanRun[], good = 0, from = -1, started = new Set(runs.map((r) => r.id))) => leadMachines({
  now: NOW, shiftMin: 480, machines, runs, jobs: runs.filter((r) => r.kind === "JOB").map((r) => job(r.id, 0)), partName: () => "Cap", started,
  booked: good ? [{ machineId: "M-03", fgItemId: "cap", at: at(from), good, reject: 0 }] : [],
});

describe("leadMachines", () => {
  it("puts running machines first, then the next to start, and idle ones last", () => {
    const r = rows([run("a", "M-02", 5, 9), run("b", "M-03", -2, 3), run("c", "M-03", 3, 6, { setupMin: 60 }), run("d", "M-04", 24 * 9, 24 * 10)]);
    expect(r.map((m) => [m.code, m.now?.id, m.next?.id])).toEqual([["M-03", "b", "c"], ["M-02", undefined, "a"], ["M-01", undefined, undefined], ["M-04", undefined, undefined]]);
    expect(r[0].next).toMatchObject({ setupMin: 60, state: "ask" });
  });
  it("is behind only when parts due a shift ago aren't booked", () => {
    const at10h = [run("b", "M-03", -10, 10)], at6h = [run("b", "M-03", -6, 10)];
    expect(rows(at6h)[0].now).toMatchObject({ due: 0, behind: false });         // still the first shift
    expect(rows(at10h)[0].now).toMatchObject({ due: 200, booked: 0, behind: true });
    expect(rows(at10h, 185)[0].now).toMatchObject({ booked: 185, behind: false }); // close enough
    expect(rows(at10h, 500, -11)[0].now).toMatchObject({ booked: 0, behind: true }); // booked for an earlier run
  });
  it("says a job is not started until someone starts it or parts are booked", () => {
    const none = new Set<string>(), r = [run("b", "M-03", -10, 10)];
    expect(rows(r, 0, -1, none)[0].now).toMatchObject({ notStarted: true, behind: false });
    expect(rows(r, 185, -1, none)[0].now).toMatchObject({ notStarted: false, behind: false });
    expect(leadKpis({ now: NOW, jobs: [], machines: rows(r, 0, -1, none), today: { good: 0, reject: 0 }, moulds: { overdue: 0, soon: 0 } }).find((t) => t.key === "behind")).toMatchObject({ value: "1", sub: "M-03: not started", needsYou: true });
  });
  it("shows maintenance as maintenance, never behind", () => {
    expect(rows([run("p", "M-01", -20, 2, { kind: "PM", qty: null, fgItemId: null })])[0].now).toMatchObject({ part: "Maintenance", behind: false, state: null });
  });
});

describe("leadKpis", () => {
  const base = { now: NOW, jobs: [], machines: [], today: { good: 0, reject: 0 }, moulds: { overdue: 0, soon: 0 } };
  const tile = (key: string, o: object) => leadKpis({ ...base, ...o }).find((t) => t.key === key)!;
  it("asks for nothing when all is well", () => {
    expect(leadKpis(base).some((t) => t.needsYou)).toBe(false);
  });
  it("counts material to ask for in the next 24 hours, and puts what needs the lead first", () => {
    const jobs = [job("a", -1), job("b", 5, { state: "more" }), job("c", 40), job("d", 2, { state: "waiting" }), job("e", 3, { state: "given", short: 1 })];
    expect(tile("ask", { jobs })).toMatchObject({ value: "2", needsYou: true, sub: "Jobs running or starting in 24 hours, 1 more this week" });
    expect(tile("short", { jobs })).toMatchObject({ value: "1", tone: "warn", needsYou: false });
    expect(leadKpis({ ...base, moulds: { overdue: 2, soon: 3 } })[0]).toMatchObject({ key: "moulds", value: "2", sub: "By shot count, 3 more due soon" });
  });
  it("names the machines that are behind, and shows today's rejects", () => {
    expect(tile("behind", { machines: rows([run("b", "M-03", -10, 10)]) })).toMatchObject({ value: "1", sub: "M-03: book production or log a stop" });
    expect(tile("made", { today: { good: 1960, reject: 40 } })).toMatchObject({ value: "1,960", sub: "40 rejected (2.0%)" });
  });
});

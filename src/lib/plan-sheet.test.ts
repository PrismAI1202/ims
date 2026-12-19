import { describe, expect, it } from "vitest";
import { insertRun, type PlanContext, type PlanPart, type PlanRun } from "./machine-plan";
import { BLANK_ROW, checkPlan, readPlanRows, type PlanSheetRow } from "./plan-sheet";
import { dayStart, HOUR } from "./plant-time";

const NOW = dayStart("2026-12-21") + 8 * HOUR;
const part = (id: string, mould: string, o: Partial<PlanPart> = {}): PlanPart => ({ fgItemId: id, code: id, name: id, mouldId: mould, mould, minTonnage: 50, secPerPart: 0.85, changeMin: null, homeMachineId: null, colourKey: "k", colour: "K", ...o });
const ctx = (): PlanContext => ({
  now: NOW, changeMin: 60, machines: [{ id: "m1", code: "M-01", tonnage: 50 }, { id: "m2", code: "M-02", tonnage: 80 }],
  parts: { A: part("A", "X"), B: part("B", "Y"), BIG: part("BIG", "Z", { minTonnage: 80 }) }, runs: [],
});
const row = (o: Partial<PlanSheetRow>): PlanSheetRow => ({ ...BLANK_ROW, ...o });
const old = (id: string, p: string, h: number, o: Partial<PlanRun> = {}): PlanRun => ({ id, machineId: "m1", kind: "JOB", start: NOW + h * HOUR, end: 0, setupMin: 0, qty: 3600, fgItemId: p, mouldId: p === "A" ? "X" : "Y", demandLineId: null, note: "", ...o });
const hours = (c: PlanContext, id: string) => { const r = c.runs.find((x) => x.id === id)!; return [(r.start - NOW) / HOUR, (r.end - NOW) / HOUR]; };

describe("reading the sheet", () => {
  it("finds the headings under a title row, whatever their order, and ignores other columns", () => {
    const { rows } = readPlanRows([["December plan"], ["Qty", "Part No", "Finish", "MACHINE"], ["1,000", "A", "x", "M-01"], ["", "", "", ""]]);
    expect(rows).toEqual([row({ machine: "M-01", part: "A", qty: "1,000" })]);
  });
  it("says what is wrong with a file it can't use", () => {
    expect(readPlanRows([["a", "b"]]).error).toMatch(/Machine and Part/);
    expect(readPlanRows([["Machine", "Part"]]).error).toMatch(/no rows/);
  });
});

describe("checking the sheet", () => {
  it("runs a machine's rows one after another and works the times out", () => {
    const c = checkPlan([row({ machine: "m-01", part: "a", qty: "7,200" }), row({ machine: "M-02", part: "B", qty: "3600" }), row({ machine: "M-01", part: "A", qty: "3600" })], ctx(), {}, true);
    expect(c.errors).toBe(0);
    expect([hours(c.ctx, "new:0"), hours(c.ctx, "new:1"), hours(c.ctx, "new:2")]).toEqual([[0, 3], [0, 2], [3, 4]]);
  });
  it("explains every row it can't plan, and leaves those out", () => {
    const c = checkPlan([
      row({ machine: "M-09", part: "A", qty: "1" }), row({ machine: "M-01", part: "ZZ", qty: "1" }), row({ machine: "M-01", part: "BIG", qty: "1" }),
      row({ machine: "M-01", part: "A", qty: "1.5" }), row({ machine: "M-01", part: "A", qty: "5", start: "soon" }), row({ machine: "M-01", part: "PM", start: "22/12/2026" }),
    ], ctx(), {}, true);
    expect(c.rows.map((r) => r.messages[0])).toEqual([
      expect.stringMatching(/No machine called M-09/), expect.stringMatching(/not a part with a BOM/), expect.stringMatching(/needs at least 80 T/),
      expect.stringMatching(/whole number/), expect.stringMatching(/not a date/), expect.stringMatching(/Give the hours/),
    ]);
    expect(c.errors).toBe(6);
    expect(c.ctx.runs).toHaveLength(0);
  });
  it("replaces only not-started jobs on the machines and times in the file", () => {
    let base = ctx();
    const started = old("started", "A", -1, { end: NOW + HOUR });
    const pm = old("pm", "A", 5, { kind: "PM", end: NOW + 6 * HOUR, qty: null, fgItemId: null, mouldId: null });
    base = { ...base, runs: [started, pm] };
    for (const r of [old("soon", "B", 1), old("later", "B", 30), old("other", "B", 1, { machineId: "m2" })]) base = insertRun(base, r);
    const c = checkPlan([row({ machine: "M-01", part: "A", qty: "3600" })], base, {}, true);
    expect(c.removed.map((r) => r.id)).toEqual(["soon"]);
    expect(c.ctx.runs.map((r) => r.id).sort()).toEqual(["later", "new:0", "other", "pm", "started"]);
    expect(hours(c.ctx, "new:0")).toEqual([1, 2]);
    const add = checkPlan([row({ machine: "M-01", part: "A", qty: "3600" })], base, {}, false);
    expect(add.removed).toEqual([]);
    expect(hours(add.ctx, "new:0")[0]).toBe(31); // after everything on the machine (later needs no change: same mould as soon)
  });
  it("puts a job on the first delivery date of the PO that still needs parts", () => {
    const line = (id: string, due: string, left: number) => ({ id, po: "PO-1", due, open: 100, left });
    const lines = { A: [line("covered", "2026-12-01", 0), line("w3", "2026-12-21", 100), line("w4", "2026-12-28", 100)] };
    const c = checkPlan([row({ machine: "M-01", part: "A", qty: "100", po: "PO-1" }), row({ machine: "M-01", part: "A", qty: "100" }), row({ machine: "M-01", part: "A", qty: "5", po: "PO-1" })], ctx(), lines, true);
    expect(["new:0", "new:1", "new:2"].map((id) => c.ctx.runs.find((r) => r.id === id)!.demandLineId)).toEqual(["w3", "w4", "w4"]);
    expect(c.rows.every((r) => r.status === "ok")).toBe(true); // not late for a date stock already covers
    const base = insertRun(ctx(), old("w", "A", 1, { machineId: "m2", qty: 100, demandLineId: "w3" }));
    expect(checkPlan([row({ machine: "M-01", part: "A", qty: "100" })], base, lines, true).ctx.runs.find((r) => r.id === "new:0")!.demandLineId).toBe("w4");
  });
  it("links the PO, and warns about late finishes and starts that have passed", () => {
    const lines = { A: [{ id: "L1", po: "PO-1", due: "2026-12-20", open: 10, left: 10 }] };
    const c = checkPlan([row({ machine: "M-01", part: "A", qty: "10", po: "po-1", start: "20/12/2026 08:00" }), row({ machine: "M-01", part: "A", qty: "10", po: "PO-9" })], ctx(), lines, true);
    expect(c.ctx.runs.find((r) => r.id === "new:0")!.demandLineId).toBe("L1");
    expect(c.rows[0].messages.join(" ")).toMatch(/has passed.*after the order is due/);
    expect(c.rows[1].messages[0]).toMatch(/no open order/);
    expect(c.errors).toBe(0);
  });
});

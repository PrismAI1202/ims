import { describe, expect, it } from "vitest";
import { buildPlannerKpis, machineLoad, type KpiInputs } from "./planner-kpis";

const NOW = new Date("2026-12-16T09:00:00.000Z");
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

const calm: KpiInputs = {
  now: NOW,
  demand: [{ type: "FIRM", dueDate: day("2026-12-20"), qty: 1000, shippedQty: 0 }],
  unplannedParts: 0,
  latePos: 0,
  toBuy: { count: 0, week: 0, late: 0, by: day("2027-01-31") },
  machines: [
    { code: "M01", jobDays: 6, blockedDays: 0, days: 6 },
    { code: "M02", jobDays: 3, blockedDays: 0, days: 6 },
  ],
};

const byKey = (inp: KpiInputs) => Object.fromEntries(buildPlannerKpis(inp).map((k) => [k.key, k]));

describe("buildPlannerKpis", () => {
  it("is all calm when nothing is late, short or unplanned", () => {
    const k = buildPlannerKpis(calm);
    expect(k.map((x) => x.key)).toEqual(["overdue", "due-week", "to-buy", "late-po", "machines"]);
    expect(k.every((x) => !x.needsYou)).toBe(true);
  });

  it("counts overdue firm and spot lines that still have something to ship, never forecast", () => {
    const k = byKey({
      ...calm,
      demand: [
        { type: "FIRM", dueDate: day("2026-12-10"), qty: 3000, shippedQty: 1000 }, // 2,000 still to ship
        { type: "SPOT", dueDate: day("2026-12-15"), qty: 500, shippedQty: 0 },
        { type: "FIRM", dueDate: day("2026-12-12"), qty: 800, shippedQty: 800 }, // shipped: not overdue
        { type: "FORECAST", dueDate: day("2026-12-01"), qty: 9000, shippedQty: 0 }, // forecast is never overdue
        { type: "FIRM", dueDate: day("2026-12-16"), qty: 100, shippedQty: 0 }, // due today: not overdue yet
      ],
    });
    expect(k.overdue.value).toBe("2");
    expect(k.overdue.sub).toBe("2,500 pcs past due, not shipped");
    expect(k.overdue.needsYou).toBe(true);
  });

  it("shows what is due in the next 7 days, red when firm demand is not yet on a machine", () => {
    const inp: KpiInputs = {
      ...calm,
      demand: [
        { type: "FIRM", dueDate: day("2026-12-16"), qty: 1000, shippedQty: 0 },
        { type: "SPOT", dueDate: day("2026-12-23"), qty: 500, shippedQty: 0 }, // exactly 7 days: inside
        { type: "FIRM", dueDate: day("2026-12-24"), qty: 700, shippedQty: 0 }, // 8 days: outside
      ],
    };
    expect(byKey(inp)["due-week"]).toMatchObject({ value: "2", sub: "1,500 pcs to ship", needsYou: false });
    expect(byKey({ ...inp, unplannedParts: 3 })["due-week"]).toMatchObject({ needsYou: true, sub: "1,500 pcs to ship · 3 parts not on a machine" });
  });

  it("flags late supplier POs", () => {
    const k = byKey({ ...calm, latePos: 1 });
    expect(k["late-po"]).toMatchObject({ value: "1", needsYou: true });
  });

  it("materials to buy: one tile for the whole period, saying how many the next 7 days need", () => {
    const buy = (count: number, week: number, late: number) => byKey({ ...calm, toBuy: { ...calm.toBuy, count, week, late } })["to-buy"];
    expect(buy(8, 5, 5)).toMatchObject({ label: "Materials to buy by 31 Jan", value: "8", sub: "5 of them needed in the next 7 days", tone: "danger", needsYou: true, href: "/mrp" });
    expect(buy(2, 2, 0).sub).toBe("All needed in the next 7 days");
    expect(buy(4, 0, 1)).toMatchObject({ sub: "1 late to order", tone: "danger", needsYou: true });
    expect(buy(3, 0, 0)).toMatchObject({ sub: "None needed in the next 7 days", tone: "warn", needsYou: false });
  });

  it("machine load is never a needs-you tile", () => {
    const k = byKey({ ...calm, machines: [{ code: "M01", jobDays: 0, blockedDays: 0, days: 6 }] });
    expect(k.machines).toMatchObject({ value: "0%", needsYou: false, sub: "1 of 1 machines idle" });
  });

  it("puts the needs-you tiles first, keeping their order", () => {
    const k = buildPlannerKpis({ ...calm, latePos: 1, demand: [{ type: "FIRM", dueDate: day("2026-12-01"), qty: 10, shippedQty: 0 }] });
    expect(k.map((x) => x.key)).toEqual(["overdue", "late-po", "due-week", "to-buy", "machines"]);
  });
});

describe("machineLoad", () => {
  it("is planned job days over the days a machine is free to run (PM and trial days are not free)", () => {
    const load = machineLoad([
      { code: "M01", jobDays: 6, blockedDays: 0, days: 6 },
      { code: "M02", jobDays: 2, blockedDays: 2, days: 6 },
      { code: "M03", jobDays: 0, blockedDays: 0, days: 6 },
    ]);
    expect(load.pct).toBe(50); // 8 job days of 16 free
    expect(load.idle).toBe(1);
    expect(load.rows.map((r) => [r.code, r.pct])).toEqual([["M01", 100], ["M02", 50], ["M03", 0]]);
  });

  it("is 0% with no machines", () => {
    expect(machineLoad([])).toMatchObject({ pct: 0, idle: 0, rows: [] });
  });
});

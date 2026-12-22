import { describe, expect, it } from "vitest";
import type { PlanRun } from "./machine-plan";
import { coverOrders, coverPart, ordersOf } from "./plan-orders";

const d = (id: string, open: number, poKey = "PO-1") => ({ id, open, poKey });
const j = (id: string, qty: number, demandLineId: string | null = null) => ({ id, qty, demandLineId });
const flat = (c: ReturnType<typeof coverOrders>) => c.lines.map((l) => [l.stock, l.jobs.map((x) => `${x.id}:${x.qty}`).join(" "), l.left]);

describe("coverOrders", () => {
  it("gives stock, then jobs in running order, to the deliveries due first", () => {
    const c = coverOrders([d("w1", 100), d("w2", 100), d("w3", 100)], 130, [j("a", 50), j("b", 60)]);
    expect(flat(c)).toEqual([[100, "", 0], [30, "a:50 b:20", 0], [0, "b:40", 60]]);
    expect([...c.spare.values()]).toEqual([0, 0]);
  });
  it("a job picked for a delivery fills it first, and the rest goes to the oldest", () => {
    const c = coverOrders([d("w1", 100), d("w2", 100)], 40, [j("a", 130, "w2")]);
    expect(flat(c)).toEqual([[40, "a:30", 30], [0, "a:100", 0]]);
  });
  it("stock comes before a job picked for the same delivery, so the job's parts go on to the next", () => {
    expect(flat(coverOrders([d("w1", 100), d("w2", 50)], 60, [j("a", 90, "w1")]))).toEqual([[60, "a:40", 0], [0, "a:50", 0]]);
  });
  it("a job made for stock covers no order", () => {
    const c = coverOrders([d("w1", 100)], 0, [{ ...j("a", 50), forStock: true }, j("b", 30)]);
    expect(flat(c)).toEqual([[0, "b:30", 70]]);
    expect(c.spare.get("a")).toBe(50);
  });
  it("keeps what no order needs as spare", () => {
    const c = coverOrders([d("w1", 10)], 0, [j("a", 25), j("b", 5, "sent-already")]);
    expect([c.spare.get("a"), c.spare.get("b")]).toEqual([15, 5]);
    expect(coverOrders([], 10, [j("a", 25)]).spare.get("a")).toBe(25);
  });
});

describe("ordersOf", () => {
  it("splits each delivery into earlier jobs, this job and what is left, per PO", () => {
    const c = coverOrders([d("w1", 100), d("w2", 100), d("x1", 50, "PO-2"), d("w3", 100)], 20, [j("a", 50), j("b", 100), j("c", 20)]);
    const [po] = ordersOf(c, "b");
    expect(ordersOf(c, "b")).toHaveLength(1);
    expect(po.shares.map((s) => [s.delivery.id, s.stock, s.earlier, s.mine, s.left, s.later, s.unplanned])).toEqual([["w1", 20, 50, 30, 0, 0, 0], ["w2", 0, 0, 70, 30, 20, 10]]);
    expect([po.left, po.later, po.unplanned]).toEqual([130, 20, 110]); // w3, which this job doesn't reach, is still part of the PO
  });
  it("is empty for a job no order needs", () => expect(ordersOf(coverOrders([d("w1", 10)], 10, [j("a", 5)]), "a")).toEqual([]));
});

describe("coverPart", () => {
  const run = (id: string, start: number, end: number, o: Partial<PlanRun> = {}): PlanRun => ({ id, machineId: "m", kind: "JOB", start, end, setupMin: 0, qty: 100, fgItemId: "A", mouldId: "x", demandLineId: null, note: "", ...o });
  it("counts only what running jobs still have to make, and a job not on the plan yet", () => {
    const ctx = { now: 50, runs: [run("late", 200, 300), run("now", 0, 100), run("done", -100, 0), run("other", 0, 100, { fgItemId: "B" })] };
    expect(flat(coverPart(ctx, "A", [d("w1", 170)], 0, j("new", 40)))).toEqual([[0, "now:50 late:100 new:20", 0]]);
  });
});

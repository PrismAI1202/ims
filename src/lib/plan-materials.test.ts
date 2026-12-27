import { describe, expect, it } from "vitest";
import type { BomSpec } from "./bom-need";
import type { PlanRun } from "./machine-plan";
import { carried, freeStock, materialTotals, mostParts, newShorts, planNeeds, readyAt, readyTimes, shortFor, stopped, stopText, type Incoming, type PlanMaterials } from "./plan-materials";

const H = 3_600_000, NOW = 1000 * H;
const line = (code: string, kind: "RESIN" | "BOP" | "PACKAGING", v: number) => ({ itemId: code, code, name: code, category: "", kind, uom: kind === "RESIN" ? "KG" : "NOS", pct: kind === "RESIN" ? v : null, qtyPerPart: kind === "RESIN" ? null : v, packSize: null });
// one part: 10 g of resin, 2 clips, 1 bag
const bom: BomSpec = { cavities: 1, partWeightG: 10, runnerWeightG: 0, lines: [line("RM", "RESIN", 100), line("CLIP", "BOP", 2), line("BAG", "PACKAGING", 1)] };
const mat = (stock: Record<string, number>, asked: PlanMaterials["asked"] = {}): PlanMaterials => ({ stock, incoming: {}, waiting: {}, boms: { A: bom }, asked });
const planShorts = (...a: Parameters<typeof planNeeds>) => new Map([...planNeeds(...a)].flatMap(([id, x]) => (x.short.length ? [[id, x.short] as const] : [])));
const DAY = 24 * H, order = (qty: number, days: number): Incoming => ({ qty, at: NOW + days * DAY, po: { id: "p", number: "PO-7", supplier: "Supplier A", due: "2027-01-03" } });
const run = (id: string, h: number, qty: number, o: Partial<PlanRun> = {}): PlanRun => ({ id, machineId: "m", kind: "JOB", start: NOW + h * H, end: NOW + (h + 10) * H, setupMin: 0, qty, fgItemId: "A", mouldId: null, demandLineId: null, note: "", ...o });

describe("material for a new job", () => {
  it("counts only what the jobs on the plan leave free", () => {
    const m = mat({ RM: 10, CLIP: 2000, BAG: 1000 }), free = freeStock([run("a", 1, 600)], m, NOW);
        expect(shortFor("A", 400, free, m)).toEqual([]);
    expect(shortFor("A", 500, free, m)).toMatchObject([{ code: "RM", need: 5, have: 4, stops: true }, { code: "CLIP", need: 1000, have: 800, stops: true }, { code: "BAG", stops: false }]);
    expect(mostParts("A", 5000, free, m)).toBe(400);
  });
  it("is not stopped by packing alone, and says how many can be made", () => {
    const m = mat({ RM: 100, CLIP: 1000, BAG: 0 }), free = freeStock([], m, NOW);
    expect(stopped(shortFor("A", 100, free, m))).toBe(false);
    expect(stopText("900 A", shortFor("A", 900, free, m), 500)).toBe("Not enough material for 900 A. CLIP CLIP: needs 1,800 NOS, 1,000 free. There is enough for 500.");
    expect(mostParts("A", 10, freeStock([], mat({}), NOW), mat({}))).toBe(0);
  });
  it("checks several in order; one that can't be made leaves its material for the next", () => {
    const m = mat({ RM: 100, CLIP: 1000, BAG: 1000 });
    const s = newShorts([run("a", 1, 100), run("x", 2, 900), run("y", 3, 400), run("z", 4, 1)], ["x", "y", "z"], m, NOW);
    expect([...s.keys()]).toEqual(["x", "z"]);
  });
});

describe("what to order for all the parts still to plan", () => {
  it("counts a shared material once, after the planned jobs have theirs and less what was requested", () => {
    const m = mat({ RM: 10, CLIP: 5000 });
    m.waiting = { RM: [{ po: "BR-1", supplier: "", qty: 3, why: "asked", due: null }, { id: "p", po: "PO-1", supplier: "S", qty: 1, why: "sent", due: null }] };
    // kept 6 kg for a, so 4 are free; x and y need 5 kg each. Alone each is 1 short, together 6.
    expect(materialTotals([run("x", 2, 500), run("y", 3, 500)], [run("a", 1, 600)], m, NOW)).toEqual([
      { itemId: "RM", code: "RM", name: "RM", uom: "KG", stock: 10, coming: 0, kept: 6, jobs: ["a"], need: 10, asked: 3, requests: ["BR-1"], ordered: 1, toOrder: 2 },
    ]);
  });
  it("says nothing when there is enough", () => expect(materialTotals([run("x", 2, 100)], [], mat({ RM: 1, CLIP: 200 }), NOW)).toEqual([]));
});

describe("material for jobs on the plan", () => {
  it("a job nobody started still needs all of its material", () => {
    const half = run("a", -5, 1000);
    expect(planShorts([half], mat({ RM: 5, CLIP: 1000, BAG: 500 }), NOW).size).toBe(0);
    expect(planShorts([{ ...half, idle: true }], mat({ RM: 5, CLIP: 1000, BAG: 500 }), NOW).get("a")).toMatchObject([{ code: "RM", need: 10 }, { code: "CLIP", need: 2000 }, { code: "BAG", need: 1000 }]);
  });
  it("serves the first to start first", () => {
    const s = planShorts([run("late", 20, 300), run("first", 1, 400)], mat({ RM: 100, CLIP: 1000, BAG: 1000 }), NOW);
    expect([...s]).toMatchObject([["late", [{ code: "CLIP", need: 600, have: 200 }]]]);
  });
  it("doesn't count material the store has already given, also when the job is planned again", () => {
    const m = mat({ RM: 0, CLIP: 0, BAG: 0 }, { a: { parts: 100, jobQty: 100, given: { RM: 1, CLIP: 200, BAG: 100 } } });
    expect(planShorts([run("a", 1, 100)], m, NOW).size).toBe(0);
    expect(planShorts([run("a", 1, 150)], m, NOW).get("a")).toMatchObject([{ need: 0.5 }, { need: 100 }, { need: 50 }]);
    expect(newShorts([run("new", 1, 100)], ["new"], carried(m, [run("a", 1, 100)], [run("new", 1, 100)]), NOW).size).toBe(0);
    expect(stopped(newShorts([run("new", 1, 100)], ["new"], m, NOW).get("new"))).toBe(true);
  });
  it("a running job only needs what it still has to make", () => {
    expect(planShorts([run("a", -5, 100)], mat({ RM: 1, CLIP: 100, BAG: 50 }), NOW).size).toBe(0);
  });
});

describe("material on an accepted order", () => {
  const plenty = { CLIP: 1e6, BAG: 1e6 };
  const coming = (...rm: Incoming[]): PlanMaterials => ({ ...mat({ RM: 2, ...plenty }), incoming: { RM: rm } });

  it("counts from the day it can be used, not before", () => {
    const m = coming(order(10, 4)), free = freeStock([], m, NOW);
    expect(readyAt("A", 200, free, m, NOW)).toBe(NOW);
    expect(readyAt("A", 1200, free, m, NOW)).toBe(NOW + 4 * DAY);
    expect(readyAt("A", 1300, free, m, NOW)).toBeNull();
    expect(newShorts([run("a", 4 * 24 - 1, 500)], ["a"], m, NOW).get("a")).toMatchObject([{ code: "RM", have: 2, from: NOW + 4 * DAY }]);
    expect(newShorts([run("a", 4 * 24, 500)], ["a"], m, NOW).size).toBe(0);
  });
  it("is not promised twice, and an early job may not take what a later one counts on", () => {
    const m = coming(order(10, 4)), late = run("late", 200, 1200), free = freeStock([late], m, NOW);
    expect(readyAt("A", 1, free, m, NOW)).toBeNull();
    const more = coming(order(10, 4), order(5, 20)), left = freeStock([late], more, NOW);
    expect(readyAt("A", 100, left, more, NOW)).toBe(NOW + 20 * DAY);
  });
  it("says which jobs wait for which delivery, and which one comes too late", () => {
    const m = coming(order(10, 4)), needs = planNeeds([run("stock", 1, 100), run("waits", 100, 600), run("early", 50, 300)], m, NOW);
    expect(needs.has("stock")).toBe(false);
    expect(needs.get("early")).toMatchObject({ waits: [], short: [{ need: 3, have: 1, from: NOW + 4 * DAY }] });
    expect(needs.get("waits")).toMatchObject({ short: [], waits: [{ code: "RM", qty: 6, po: { number: "PO-7" } }] });
    expect(readyTimes([run("waits", 100, 600)], m, NOW)).toEqual({ waits: NOW + 4 * DAY });
  });
  it("names the order that doesn't count yet", () => {
    const m: PlanMaterials = { ...mat({ RM: 0, ...plenty }), waiting: { RM: [{ po: "PO-9", supplier: "Supplier B", qty: 50, why: "sent", due: "2027-01-03" }] } };
    expect(stopText("100 A", shortFor("A", 100, freeStock([], m, NOW), m), 0)).toBe("Not enough material for 100 A. RM RM: needs 1 KG, none free; PO-9 (Supplier B) is not accepted by the supplier yet. An order counts once the supplier has accepted it with a delivery date.");
  });
});

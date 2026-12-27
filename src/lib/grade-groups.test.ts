import { describe, expect, it } from "vitest";
import { filterOf, findGroups, groupState, stockScale, type GroupFacts } from "./grade-groups";

const g = (statuses: string, x: Partial<GroupFacts> = {}): GroupFacts => ({
  name: "PP Talc", code: "EQ-RM-001", itemCode: "RM-4", onHand: 100, min: 50, ...x,
  grades: [...statuses].map((s, i) => ({ status: s === "A" ? "APPROVED" as const : s === "P" ? "PENDING_QA" as const : "REJECTED" as const, gradeName: `Grade ${i}`, itemCode: null, supplierName: "Supplier A" })),
});

describe("groupState", () => {
  it.each([
    ["AA", {}, "ok", "2 approved sources"], ["AAP", {}, "warn", "1 grade waiting for admin"], ["AAPP", {}, "warn", "2 grades waiting for admin"],
    ["A", {}, "warn", "Only one approved source"], ["AP", {}, "warn", "Only one approved source. 1 waiting for admin"],
    ["P", {}, "warn", "No approved grade yet. 1 waiting for admin"], ["", {}, "danger", "No grades yet"], ["R", {}, "danger", "No approved grade"],
    ["AA", { onHand: 10 }, "danger", "Below minimum"], ["A", { onHand: 10 }, "danger", "Below minimum, and only one approved source"], ["", { onHand: 10 }, "danger", "Below minimum, and no approved grade"],
  ])("%s %o", (s, x, tone, text) => { expect(groupState(g(s, x))).toEqual({ tone, text }); });
});

describe("stockScale", () => {
  it("never looks full when stock is low", () => {
    const s = stockScale(210, 500);
    expect(s.low).toBe(true); expect(s.fill).toBeLessThan(s.mark!); expect(s.fill).toBeCloseTo(36.5, 1);
  });
  it("reaches the mark exactly at the minimum", () => { const s = stockScale(500, 500); expect(s.fill).toBe(s.mark); expect(s.low).toBe(false); });
  it("has no mark without a minimum, and copes with nothing at all", () => { expect(stockScale(100, 0).mark).toBeNull(); expect(stockScale(0, 0)).toEqual({ fill: 0, mark: null, low: false }); });
});

describe("findGroups", () => {
  const all = [g("AA"), g("AP"), g("", { name: "Carton", onHand: 1 })];
  it("filters by what needs doing", () => { expect(["all", "waiting", "needs", "low", "nonsense"].map((k) => findGroups(all, "", filterOf(k)).length)).toEqual([3, 1, 2, 1, 3]); });
  it("searches names, grades and suppliers, on top of the filter", () => { expect(findGroups(all, "carton", "all")).toHaveLength(1); expect(findGroups(all, "supplier a", "needs")).toHaveLength(1); });
});

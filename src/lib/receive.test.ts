import { describe, expect, it } from "vitest";
import { arrivalFilter, dueState, inFilter, iqcProblem, packsText, receiveHref, receiveTab, resultOf, splitOf, standardIqc } from "./receive";

const check = (ok: boolean, over = {}) => ({ key: "c", label: "Moisture", ok, ...over });

describe("what is coming", () => {
  it("puts a PO by its date, and filters by it", () => {
    expect([dueState("2027-01-01", "2027-01-02"), dueState("2027-01-02", "2027-01-02"), dueState("2027-01-03", "2027-01-02"), dueState(null, "2027-01-02")]).toEqual(["overdue", "today", "later", "undated"]);
    expect([inFilter("iqc", "dock"), inFilter("grn", "dock"), inFilter("overdue", "dock"), inFilter("undated", "later"), inFilter("today", "all")]).toEqual([true, true, false, true, true]);
    expect([arrivalFilter("nope"), receiveTab("nope"), receiveHref("deliveries"), receiveHref("returns")]).toEqual(["all", "deliveries", "/receive", "/receive?tab=returns"]);
  });
});

describe("IQC at the dock", () => {
  const on = (over: object) => iqcProblem({ decision: "APPROVED", checks: [check(true)], qty: 100, uom: "KG", failed: 0, ...over });
  it("lets a lot pass whole, in part, or not at all", () => {
    expect([on({}), on({ failed: 40 }), on({ decision: "REJECTED" })]).toEqual([null, null, null]);
    expect(on({ failed: 100 })?.message).toMatch(/reject the lot/);
    expect(on({ failed: 120 })?.message).toMatch(/Only 100 KG/);
    expect(on({ failed: 1.5, uom: "NOS" })?.message).toMatch(/whole numbers/);
  });
  it("holds the whole lot, or the part that failed", () => {
    expect(on({ checks: [check(false, { holds: true })] })?.message).toMatch(/holds the whole lot/);
    expect(on({ checks: [check(false, { holds: true })], decision: "DEVIATED" })).toBeNull();
    expect(on({ checks: [check(false, { holdsPart: true })] })?.message).toMatch(/Enter how much/);
    expect(on({ checks: [check(false, { holdsPart: true })], failed: 10 })).toBeNull();
  });
  it("splits what was counted into the GRN and the return", () => {
    expect(splitOf({ counted: 100, decision: "APPROVED", failed: 30.1 })).toEqual({ accepted: 69.9, rejected: 30.1 });
    expect(splitOf({ counted: 100, decision: "REJECTED", failed: 0 })).toEqual({ accepted: 0, rejected: 100 });
    expect(splitOf({ counted: 100, decision: null, failed: 0 })).toEqual({ accepted: 0, rejected: 0 });
  });
  it("has checks for an item without a preset, and words for the answer", () => {
    expect([standardIqc("RM_RESIN").length, standardIqc("BOP").length]).toEqual([3, 2]);
    expect([resultOf({ decision: null, failed: 0 }).text, resultOf({ decision: "APPROVED", failed: 2 }).text, resultOf({ decision: "DEVIATED", failed: 0 }).text]).toEqual(["To check", "Part rejected", "On deviation"]);
    expect([packsText(4, 100, "KG"), packsText(1, 30, "KG"), packsText(null, 30, "KG")]).toEqual(["4 packs of 25 KG", "1 pack of 30 KG", null]);
  });
});

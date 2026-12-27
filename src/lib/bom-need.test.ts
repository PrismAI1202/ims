import { describe, expect, it } from "vitest";
import { amountText, needsFor, neededBefore, shortBy, shotsFor, type BomMaterial, type BomSpec } from "./bom-need";

const mat = (itemId: string, o: Partial<BomMaterial>): BomMaterial => ({ itemId, code: itemId, name: itemId, category: "RM_RESIN", kind: "RESIN", uom: "KG", pct: null, qtyPerPart: null, packSize: null, ...o });
const bom: BomSpec = {
  cavities: 4, partWeightG: 6, runnerWeightG: 1,
  lines: [mat("resin", { pct: 95, packSize: 25 }), mat("mb", { kind: "MASTERBATCH", pct: 5 }), mat("insert", { kind: "BOP", qtyPerPart: 2, uom: "NOS" }), mat("carton", { kind: "PACKAGING", qtyPerPart: 0.0007, uom: "NOS" })],
};

describe("needsFor", () => {
  it("counts whole shots with their runners, whole pieces and whole sacks", () => {
    expect(shotsFor(4001, 4)).toBe(1001);
    // 1,001 shots x 25 g = 25.025 kg
    expect(needsFor(bom, 4001).map((x) => [x.line.itemId, x.qty, x.packs])).toEqual([["resin", 23.78, 1], ["mb", 1.26, null], ["insert", 8002, null], ["carton", 3, null]]);
  });
  it("needs nothing for no parts", () => expect(needsFor(bom, 0).every((x) => x.qty === 0)).toBe(true));
  it("weighs packing bought by the kg instead of rounding it to whole pieces", () => {
    const bag = mat("bag", { kind: "PACKAGING", qtyPerPart: 0.009, uom: "KG" });
    expect(needsFor({ cavities: 1, partWeightG: 58, runnerWeightG: 0, lines: [bag] }, 2500)[0].qty).toBe(22.5);
    expect(amountText(bag)).toBe("0.009 kg a part");
    expect(amountText({ pct: null, qtyPerPart: 0.02, uom: "NOS" })).toBe("1 for every 50 parts");
  });
});

describe("neededBefore", () => {
  it("gives shared materials to the jobs that run first", () => {
    const a = needsFor(bom, 4000), b = needsFor(bom, 4000), { before, total } = neededBefore([a, b]);
    expect([before[0].get("resin"), before[1].get("resin"), total.get("resin")]).toEqual([0, 23.75, 47.5]);
    expect([shortBy(23.75, 30, before[0].get("resin")!), shortBy(23.75, 30, before[1].get("resin")!), shortBy(5, 10, 40)]).toEqual([0, 17.5, 5]);
  });
});

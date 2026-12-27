import { describe, expect, it } from "vitest";
import { bagsFor, readBagTags, spreadOverBags, type Bag } from "./bag-picks";

const bags: Bag[] = [
  { lotNumber: "L1-P01", bin: "A-1-1", qty: 25, packNo: 1 },
  { lotNumber: "L1-P02", bin: "A-1-1", qty: 25, packNo: 2 },
  { lotNumber: "L1-P03", bin: "A-1-2", qty: 25, packNo: 3 },
];

describe("spreadOverBags", () => {
  it("takes bags in order when none is scanned", () => {
    expect(spreadOverBags("L1", bags, 40, [])).toEqual([
      { lotNumber: "L1-P01", bin: "A-1-1", qty: 25 },
      { lotNumber: "L1-P02", bin: "A-1-1", qty: 15 },
    ]);
  });
  it("takes the scanned bags first and tags them", () => {
    expect(spreadOverBags("L1", bags, 50, ["l1-p03", "L1-P01"])).toEqual([
      { lotNumber: "L1-P03", bin: "A-1-2", qty: 25, bagTag: "L1-P03" },
      { lotNumber: "L1-P01", bin: "A-1-1", qty: 25, bagTag: "L1-P01" },
    ]);
  });
  it("refuses a tag that isn't a bag of the lot, and more than the lot holds", () => {
    expect(() => spreadOverBags("L1", bags, 10, ["L2-P01"])).toThrow(/isn't a bag of lot L1/);
    expect(() => spreadOverBags("L1", bags, 80, [], "kg")).toThrow(/only 75 kg/);
  });
  it("writes typed tags of an unsplit lot on its lines", () => {
    const one: Bag[] = [{ lotNumber: "L9", bin: "B-1-1", qty: 100, packNo: null }];
    expect(spreadOverBags("L9", one, 50, ["S-11", "S-12"])).toEqual([{ lotNumber: "L9", bin: "B-1-1", qty: 50, bagTag: "S-11, S-12" }]);
  });
  it("reads tags one per line or comma, without repeats", () => {
    expect(readBagTags("A\n b ,a,,\nC")).toEqual(["A", "b", "C"]);
  });
});

describe("bagsFor", () => {
  it("counts the bags a quantity takes", () => {
    expect(bagsFor([{ qty: 25 }, { qty: 25 }, { qty: 25 }], 40, 25)).toEqual({ count: 2, opened: true });
    expect(bagsFor([{ qty: 25 }, { qty: 25 }], 50, null)).toEqual({ count: 2, opened: false });
    expect(bagsFor([], 60, 25)).toEqual({ count: 3, opened: true });
    expect(bagsFor([], 60, null)).toBeNull();
  });
});

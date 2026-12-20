import { describe, expect, it } from "vitest";
import { pageOf, recallFigures, recallGroups, type RecallLot } from "./trace-recall";

const lot = (x: Partial<RecallLot>): RecallLot => ({ part: "P1", lot: "L1", run: "R1", qty: 10, here: 0, shipped: 0, chip: "", tone: "ok", where: "", customers: [], sentTo: [], src: [0], regrind: [], canHold: false, ...x });
const products = [{ code: "P1", name: "Cap" }, { code: "P2", name: "Clip" }];
const lots = [
  lot({ lot: "L1", here: 4, shipped: 6, customers: ["Apex", "Cosmo"], sentTo: ["Apex"], canHold: true }),
  lot({ lot: "L2", run: "R2", shipped: 10, customers: ["Apex", "Bright"], sentTo: ["Apex", "Bright"], src: [1] }),
  lot({ lot: "L3", run: "R2", part: "P2", here: 10, src: [0, 1] }),
];
const all = { src: null, show: "all", q: "" } as const;

describe("recallGroups", () => {
  it("counts a part-shipped lot as both shipped and not shipped", () => {
    expect(recallGroups(products, lots, all).count).toEqual({ all: 3, open: 2, shipped: 2 });
  });
  it("keeps a product only while one of its lots passes", () => {
    expect(recallGroups(products, lots, { ...all, show: "shipped" }).groups.map((g) => [g.code, g.lots.length])).toEqual([["P1", 2]]);
    expect(recallGroups(products, lots, { ...all, src: 1 }).groups.map((g) => [g.code, g.lots.map((l) => l.lot)])).toEqual([["P1", ["L2"]], ["P2", ["L3"]]]);
  });
  it("finds by part name, lot, run or customer, every word", () => {
    const find = (q: string) => recallGroups(products, lots, { ...all, q }).groups.flatMap((g) => g.lots.map((l) => l.lot));
    expect([find("clip"), find("l1"), find("r2"), find("apex bright"), find("nobody")]).toEqual([["L3"], ["L1"], ["L2", "L3"], ["L2"], []]);
  });
});

it("recallFigures follow the source only, and count only customers that were sent parts", () => {
  expect(recallFigures(lots, null)).toEqual({ products: 2, lots: 3, runs: 2, shipped: 16, customers: 2, here: 14, holdable: 1 });
  expect(recallFigures(lots, 1)).toMatchObject({ lots: 2, shipped: 10, here: 10 });
});

it("pageOf stays inside the list", () => {
  expect(pageOf([1, 2, 3, 4, 5, 6, 7], 1)).toEqual({ rows: [6, 7], at: 1, last: 1, from: 6, to: 7 });
  expect(pageOf([1, 2], 9).rows).toEqual([1, 2]);
  expect(pageOf([], 0)).toMatchObject({ from: 0, to: 0, last: 0 });
});

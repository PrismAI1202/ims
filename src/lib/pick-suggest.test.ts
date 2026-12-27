import { describe, expect, it } from "vitest";
import { boxesFor, pickSuggestions, startLines } from "./pick-suggest";

const box = (itemId: string, qty: number, customerId = "A") => ({ customerId, itemId, qty });
const due = (itemId: string, open: number, date: string, customerId = "A") => ({ customerId, itemId, open, due: date, soon: date < "2027-01-10" });

describe("what a pick list starts with", () => {
  it("offers what whole boxes make, never over the order unless one box is", () => {
    expect(boxesFor(1000, [400, 400, 400])).toBe(800);
    expect(boxesFor(1000, [400, 400, 200, 400])).toBe(1000);
    expect(boxesFor(100, [400])).toBe(400);
    expect(boxesFor(100, [])).toBe(0);
  });
  it("puts parts that are ready first and keeps the others apart", () => {
    const all = pickSuggestions([due("P1", 4000, "2027-01-01"), due("P2", 500, "2027-01-03"), due("P2", 500, "2027-01-08"), due("P3", 0, "2027-01-01")], [box("P2", 500), box("P2", 500), box("P2", 500), box("P9", 50, "B")]);
    expect(all.map((s) => [s.itemId, s.qty, s.load, s.due])).toEqual([["P2", 1000, 1000, "2027-01-03"], ["P9", 50, 50, null], ["P1", 4000, 0, "2027-01-01"]]);
    expect(startLines(all, "A").map((s) => s.itemId)).toEqual(["P2"]);
    expect(startLines(all, "B")).toEqual([]); // boxed, but nobody ordered it: offered, not filled in
  });
  it("looks past the next two weeks only for the next delivery that is boxed", () => {
    const all = pickSuggestions([due("P1", 300, "2027-01-20"), due("P1", 300, "2027-01-27"), due("P2", 300, "2027-01-20")], [box("P1", 300), box("P1", 300)]);
    expect(all).toEqual([{ customerId: "A", itemId: "P1", qty: 300, load: 300, due: "2027-01-20" }]);
  });
});

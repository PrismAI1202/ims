import { describe, expect, it } from "vitest";
import { poCount, whyFor, whyNeeded, type WhyProduct } from "./mrp-why";

const order = (po: string | null, due: string, qty: number, customer = "Customer A", estimate = false) => ({ customer, po, due, qty, estimate });
const product = (over: Partial<WhyProduct>): WhyProduct => ({ code: "PRD-1", name: "Part", make: 100, covered: 0, demand: [], ...over });
const total = (l: { qty: number }[]) => l.reduce((a, x) => a + x.qty, 0);

describe("whyNeeded", () => {
  it("shares the need over the POs, and adds up to it", () => {
    const why = whyNeeded([{ fgItemId: "p", qty: 50 }], new Map([["p", product({ demand: [order("PO-2", "2027-01-09", 40), order("PO-1", "2027-01-03", 60)] })]]));
    expect(why.map((u) => [u.po, u.parts, u.qty])).toEqual([["PO-1", 60, 30], ["PO-2", 40, 20]]);
    expect(total(why)).toBeCloseTo(50);
  });
  it("an order that stock covers is not a reason to buy", () => {
    const why = whyNeeded([{ fgItemId: "p", qty: 10 }], new Map([["p", product({ make: 20, covered: 70, demand: [order("PO-1", "2027-01-03", 60), order("PO-2", "2027-01-09", 30)] })]]));
    expect(why.map((u) => [u.po, u.parts])).toEqual([["PO-2", 20]]);
  });
  it("parts made beyond the orders are shown as refilling the stock", () => {
    const why = whyNeeded([{ fgItemId: "p", qty: 10 }], new Map([["p", product({ make: 100, demand: [order("PO-1", "2027-01-03", 60)] })]]));
    expect(why.map((u) => [u.kind, u.parts])).toEqual([["order", 60], ["stock", 40]]);
    expect(whyFor(why[1])).toBe("To refill its stock");
    expect(total(why)).toBeCloseTo(10);
  });
  it("puts the weeks of one PO together and lists what is due first, estimates last", () => {
    const why = whyNeeded([{ fgItemId: "p", qty: 9 }, { fgItemId: "q", qty: 4 }], new Map([
      ["p", product({ make: 90, demand: [order(null, "2027-01-01", 30, "Customer B", true), order("PO-1/W1", "2027-01-05", 30), order("PO-1/W2", "2027-01-12", 30)] })],
      ["q", product({ code: "PRD-2", make: 10, demand: [order("PO-9", "2027-01-02", 10)] })],
    ]));
    expect(why.map((u) => [u.code, u.po, u.kind, u.parts])).toEqual([["PRD-2", "PO-9", "order", 10], ["PRD-1", "PO-1", "order", 60], ["PRD-1", null, "estimate", 30]]);
    expect(poCount(why)).toBe(2);
  });
});

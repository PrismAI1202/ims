import { describe, expect, it } from "vitest";
import { changePct, pctText, priceAt, steps, type PricePoint, rupees } from "./price-history";

const p = (date: string, price: number): PricePoint => ({ date, price, source: "approved" });

describe("price steps", () => {
  it("sorts, keeps the last price of a day and drops repeats", () => {
    expect(steps([p("2026-03-01", 12), p("2026-01-01", 10), p("2026-02-01", 10), p("2026-03-01", 13)]).map((x) => [x.date, x.price])).toEqual([["2026-01-01", 10], ["2026-03-01", 13]]);
  });
  it("holds a price until the next one starts", () => {
    const s = [p("2026-01-01", 10), p("2026-03-01", 13)];
    expect(["2025-12-31", "2026-02-28", "2026-03-01", "2027-01-01"].map((d) => priceAt(s, d))).toEqual([null, 10, 13, 13]);
  });
  it("gives the change in percent", () => {
    expect([pctText(changePct(108, 112)), pctText(changePct(100, 95)), pctText(changePct(null, 5))]).toEqual(["+3.7%", "−5%", ""]);
  });
});

it("writes paise in full and whole rupees without them", () => {
  expect([7.7, 105, 4.65, 0.1234].map(rupees)).toEqual(["₹7.70", "₹105", "₹4.65", "₹0.1234"]);
});

import { describe, expect, it } from "vitest";
import { nextSort, parseSort, sortParam, sortRows, textValues, type SortBy } from "./sort";

const by: SortBy<{ n: string; q: number | null }> = { n: { of: (r) => r.n, first: "asc" }, q: { of: (r) => r.q, first: "desc" } };
const rows = [{ n: "PO-10", q: 5 }, { n: "PO-9", q: null }, { n: "PO-1", q: 20 }];

describe("sorting a list", () => {
  it("sorts codes by their numbers, and keeps empty ones last both ways", () => {
    expect(sortRows(rows, by.n.of, "asc").map((r) => r.n)).toEqual(["PO-1", "PO-9", "PO-10"]);
    expect(sortRows(rows, by.q.of, "asc").map((r) => r.q)).toEqual([5, 20, null]);
    expect(sortRows(rows, by.q.of, "desc").map((r) => r.q)).toEqual([20, 5, null]);
  });
  it("starts each column its own way and turns round on the second click", () => {
    const first = nextSort(null, "q", by);
    expect(first.dir).toBe("desc");
    expect(nextSort(first, "q", by).dir).toBe("asc");
    expect(nextSort(first, "n", by)).toEqual({ key: "n", dir: "asc" });
  });
  it("goes through the address and ignores what it doesn't know", () => {
    expect(parseSort(sortParam({ key: "q", dir: "desc" }), by)).toEqual({ key: "q", dir: "desc" });
    expect([parseSort("toString", by), parseSort("", by), parseSort(undefined, by)]).toEqual([null, null, null]);
  });
});

describe("reading a column of cell text", () => {
  it("reads quantities, money and signs as numbers", () => expect(textValues(["1,500 kg", "₹12.50", "−3 kg", "—", "12/40 pcs"])).toEqual([1500, 12.5, -3, null, 12]));
  it("reads dates as dates", () => {
    const [a, b] = textValues(["02 Jan 2027", "30 Dec 2026"]) as number[];
    expect(a).toBeGreaterThan(b);
    expect(textValues(["2026-12-19 10:20", ""])).toEqual(["2026-12-19 10:20", null]);
  });
  it("keeps codes as text, even when they start with a number", () => expect(textValues(["26-001", "26-010"])).toEqual(["26-001", "26-010"]));
});

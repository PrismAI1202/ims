import { expect, it } from "vitest";
import { lineChanged, orderValue, revisions, type Snap } from "./po-revisions";

const s = (qty: number, price: number | null = 10, date: string | null = "2027-01-05"): Snap => ({ qty, price, date });
const line = (itemId: string, snap: Snap) => ({ itemId, code: itemId.toUpperCase(), name: `Item ${itemId}`, uom: "KG", ...snap });
const names = new Map([["c", { code: "C", name: "Item c", uom: "PCS" }]]);

it("shows the whole order after each amendment, worked back from today", () => {
  // First: a 100, b 50, c 5. R1: a to 120, c removed. R2: b's price up, d added.
  const r2 = [{ itemId: "b", code: "B", before: s(50), after: s(50, 12) }, { itemId: "d", code: "D", before: null, after: s(7) }];
  const r1 = [{ itemId: "a", code: "A", before: s(100), after: s(120) }, { itemId: "c", code: "C", before: s(5), after: null }];
  const [two, one] = revisions([line("a", s(120)), line("b", s(50, 12)), line("d", s(7))], [r2, r1], names);
  expect(two.map((l) => [l.code, l.before?.qty ?? null, l.after?.qty ?? null, lineChanged(l)])).toEqual([["A", 120, 120, false], ["B", 50, 50, true], ["D", null, 7, true]]);
  expect(one.map((l) => [l.code, l.before?.qty ?? null, l.after?.qty ?? null, lineChanged(l)])).toEqual([["A", 100, 120, true], ["B", 50, 50, false], ["C", 5, null, true]]);
  expect(one[2].name).toBe("Item c");
  expect(orderValue(one.map((l) => l.before))).toBe(1550);
  expect(orderValue(one.map((l) => l.after))).toBe(1700);
});

it("a cancelled order ends with nothing on it", () => {
  const [last, first] = revisions([line("a", s(120))], [[{ itemId: "a", code: "A", before: s(120), after: null }], [{ itemId: "a", code: "A", before: s(100), after: s(120) }]], new Map(), true);
  expect([last[0].before?.qty, last[0].after]).toEqual([120, null]);
  expect([first[0].before?.qty, first[0].after?.qty]).toEqual([100, 120]);
});

it("gives no value when prices are hidden", () => expect(orderValue([s(5, null)])).toBeNull());

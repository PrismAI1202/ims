import { describe, expect, it } from "vitest";
import { boxRanges, pickBoxes } from "./pick-boxes";

const b = (...q: number[]) => q.map((qty, i) => ({ code: i + 1, qty }));
const codes = (r: ReturnType<typeof pickBoxes<{ code: number; qty: number }>>) => [r.picks.map((p) => p.code), r.left];

describe("pickBoxes", () => {
  it("takes the oldest boxes when they add up", () => expect(codes(pickBoxes(b(500, 500, 500), 1000))).toEqual([[1, 2], 0]));
  it("skips a box that would be too many", () => expect(codes(pickBoxes(b(500, 500, 200), 700))).toEqual([[1, 3], 0]));
  it("finds another set when the oldest leave a gap", () => expect(codes(pickBoxes(b(200, 500, 500), 1000))).toEqual([[2, 3], 0]));
  it("says what no box covers", () => {
    expect(codes(pickBoxes(b(500, 300), 1000))).toEqual([[1, 2], 200]);
    expect(codes(pickBoxes(b(), 40))).toEqual([[], 40]);
  });
  it("never uses a box twice, and is exact whenever some set of boxes is", () => {
    let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let t = 0; t < 300; t++) {
      const boxes = b(...Array.from({ length: 1 + rnd(8) }, () => 1 + rnd(9))), want = 1 + rnd(30);
      const sums = new Set([0]); for (const x of boxes) for (const s of [...sums]) sums.add(s + x.qty);
      const r = pickBoxes(boxes, want), got = r.picks.reduce((a, p) => a + p.qty, 0);
      expect(new Set(r.picks).size).toBe(r.picks.length);
      expect(got + r.left).toBe(want);
      expect(r.left === 0).toBe(sums.has(want));
    }
  });
});

it("shortens runs of box numbers", () => {
  expect(boxRanges(["BX-1-0003", "BX-1-0001", "BX-1-0002", "BX-1-0007", "BX-1-0008", "BX-2-0009"])).toEqual(["BX-1-0001 to 0003", "BX-1-0007", "BX-1-0008", "BX-2-0009"]);
  expect(boxRanges([])).toEqual([]);
});

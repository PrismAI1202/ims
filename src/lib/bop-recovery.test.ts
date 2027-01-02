import { describe, expect, it } from "vitest";
import { bopsInside, leastStuckParts, wrongGood, wrongStuckParts } from "./bop-recovery";

describe("bought-out parts taken out before regrind", () => {
  it("counts what is inside the parts, without rounding noise", () => {
    expect(bopsInside({ perPart: 4 }, 12)).toBe(48);
    expect(bopsInside({ perPart: 0.1 }, 3)).toBe(0.3);
  });
  it("wants a number for each, whole when they are counted, and no more than there are", () => {
    const b = { code: "INS", perPart: 4 };
    expect(wrongGood(b, 2, undefined)).toMatch(/of the 8 INS/);
    expect(wrongGood(b, 2, NaN)).toMatch(/Enter how many/);
    expect(wrongGood(b, 2, -1)).toMatch(/whole number/);
    expect(wrongGood(b, 2, 1.5)).toMatch(/whole number/);
    expect(wrongGood(b, 2, 9)).toMatch(/Only 8 INS are in 2 parts/);
    expect([wrongGood(b, 2, 5, 3), wrongGood(b, 2, 0, 8)]).toEqual([null, null]);
    expect(wrongGood(b, 2, 6, 3)).toMatch(/Only 8 INS/);
    expect(wrongGood(b, 2, 0, 1.5)).toMatch(/not extracted as a whole number/);
    expect([wrongGood(b, 2, 0), wrongGood(b, 2, 8), wrongGood({ code: "TAPE", perPart: 0.5 }, 3, 1.2)]).toEqual([null, null, null]);
  });
  it("wants the parts that still hold something: no fewer than fit, no more than there are", () => {
    const bops = [{ itemId: "a", perPart: 4 }, { itemId: "b", perPart: 1 }], wrong = (parts: number, a: number, b = 0) => wrongStuckParts(bops, 5, { parts, items: { a, b } });
    expect([leastStuckParts(bops, {}), leastStuckParts(bops, { a: 5 }), leastStuckParts(bops, { a: 1, b: 3 })]).toEqual([0, 2, 3]);
    expect([wrong(0, 0), wrong(2, 5), wrong(5, 5)]).toEqual([null, null, null]);
    expect(wrong(0, 1)).toMatch(/at least 1 part\./);
    expect(wrong(6, 7)).toMatch(/Only 5 parts/);
    expect(wrong(3, 2)).toMatch(/Only 2 not extracted/);
    expect(wrong(1, 0)).toMatch(/Enter what/);
  });
});

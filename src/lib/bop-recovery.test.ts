import { describe, expect, it } from "vitest";
import { bopsInside, wrongGood } from "./bop-recovery";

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
    expect([wrongGood(b, 2, 0), wrongGood(b, 2, 8), wrongGood({ code: "TAPE", perPart: 0.5 }, 3, 1.2)]).toEqual([null, null, null]);
  });
});

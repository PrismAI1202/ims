import { describe, expect, it } from "vitest";
import { pdiSampleSize, spreadSample } from "./pdi-sample";

describe("PDI sample", () => {
  it("opens √N + 1 boxes, never more than the lot has", () => {
    expect([0, 1, 2, 3, 9, 41, 100].map(pdiSampleSize)).toEqual([0, 1, 2, 3, 4, 8, 11]);
  });

  it("spreads the sample from the first box to the last", () => {
    const codes = Array.from({ length: 41 }, (_, i) => `B${i + 1}`);
    const s = spreadSample(codes, 8);
    expect(s).toHaveLength(8);
    expect(s[0]).toBe("B1");
    expect(s.at(-1)).toBe("B41");
    expect(spreadSample(["A", "B"], 5)).toEqual(["A", "B"]);
    expect(spreadSample(["A", "B", "C"], 1)).toEqual(["A"]);
  });
});

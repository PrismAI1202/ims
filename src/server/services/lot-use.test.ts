import { describe, expect, it } from "vitest";
import { packingNeed, takeFrom } from "./lot-use";

describe("taking counted materials off lots", () => {
  it("goes through the packs in order and says what is missing", () => {
    const out = [{ lotId: "P1", qty: 600 }, { lotId: "P2", qty: 600 }];
    expect(takeFrom(out, 800)).toEqual({ uses: [{ lotId: "P1", qty: 600 }, { lotId: "P2", qty: 200 }], short: 0 });
    expect(takeFrom(out, 1500).short).toBe(300);
  });
  it("doesn't take again what the operator named", () => {
    expect(takeFrom([{ lotId: "P1", qty: 600 }, { lotId: "P2", qty: 600 }], 200, [{ lotId: "P1", qty: 500 }])).toEqual({ uses: [{ lotId: "P1", qty: 100 }, { lotId: "P2", qty: 100 }], short: 0 });
  });
});

describe("packing for boxes", () => {
  it("uses whole cartons per box, and bags per part", () => {
    expect(packingNeed(0.0005, "NOS", [2000, 2000, 700])).toBe(3);
    expect(packingNeed(0.004, "NOS", [250, 250])).toBe(2);
    expect(packingNeed(1, "NOS", [250, 100])).toBe(350);
    expect(packingNeed(0.01, "KG", [250, 100])).toBe(3.5);
  });
});

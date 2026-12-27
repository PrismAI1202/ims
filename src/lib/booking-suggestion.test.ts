import { describe, expect, it } from "vitest";
import { suggestBooking } from "./booking-suggestion";

describe("suggestBooking", () => {
  const feed = [
    { itemId: "resin", regrind: false, pct: 98, lots: ["LOT-1", "LOT-0"] }, // regrind may stand in for up to 3% of it
    { itemId: "mb", regrind: false, pct: 2, lots: [] },
    { itemId: "rg", regrind: true, pct: 3, lots: ["LOT-9"] },
  ];
  it("books what is left, in whole shots, with material from the newest lot given to the machine", () => {
    const s = suggestBooking({ left: 1000, cavities: 4, partWeightG: 25, runnerWeightG: 10, feed })!;
    expect(s.good).toBe(1000);
    expect(s.shots).toBe(250);
    expect(s.rejected).toBe(0);
    // 250 shots x (4 x 25 g + 10 g) = 27.5 kg of material; 95% is resin, 3% regrind
    expect(s.lots.resin).toEqual({ lot: "LOT-1", qty: 26.13 });
    expect(s.lots.rg).toEqual({ lot: "LOT-9", qty: 0.83 });
    expect(s.lots.mb).toBeUndefined(); // no lot was issued to this machine, so nothing is guessed
  });
  it("suggests the default blend when no regrind was given to the machine", () => {
    const s = suggestBooking({ left: 1000, cavities: 4, partWeightG: 25, runnerWeightG: 10, feed: feed.map((f) => (f.regrind ? { ...f, lots: [] } : f)) })!;
    expect(s.lots.resin).toEqual({ lot: "LOT-1", qty: 26.95 }); // 98% of 27.5 kg
    expect(s.lots.rg).toBeUndefined();
  });
  it("rounds shots up and gives nothing when there is nothing left to book", () => {
    expect(suggestBooking({ left: 1001, cavities: 4, partWeightG: 25, runnerWeightG: 10, feed })!.shots).toBe(251);
    expect(suggestBooking({ left: 0, cavities: 4, partWeightG: 25, runnerWeightG: 10, feed })).toBeNull();
  });
});

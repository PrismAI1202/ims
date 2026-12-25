import { describe, expect, it } from "vitest";
import { expectedConsumption, regrindLimit, regrindShare, runnerKg, splitRegrind, validateAlternates, validateBomLines, validateBooking, type BomLineInput } from "./bom-math";

describe("regrind on the shop floor", () => {
  it("takes the strictest limit among the resins, ignoring other lines and resins without one", () => {
    expect(regrindLimit([{ kind: "RESIN", maxRegrindPct: 25 }, { kind: "RESIN", maxRegrindPct: 20 }, { kind: "REGRIND", maxRegrindPct: 5 }])).toBe(20);
    expect(regrindLimit([{ kind: "RESIN", maxRegrindPct: null }, { kind: "MASTERBATCH" }])).toBeUndefined();
  });

  it("measures regrind against blend material only, not inserts or packaging", () => {
    expect(regrindShare([{ kind: "RESIN", qty: 70 }, { kind: "MASTERBATCH", qty: 5 }, { kind: "REGRIND", qty: 25 }, { kind: "BOP", qty: 400 }])).toBe(25);
    expect(regrindShare([{ kind: "BOP", qty: 10 }])).toBeNull();
  });
});

const good: BomLineInput[] = [
  { itemId: "pp", kind: "RESIN", pct: 95 },
  { itemId: "mb", kind: "MASTERBATCH", pct: 5 },
  { itemId: "insert", kind: "BOP", qtyPerPart: 2 },
  { itemId: "box", kind: "PACKAGING", qtyPerPart: 0.01 },
];

describe("validateBomLines", () => {
  it("accepts resin and masterbatch that add to 100", () => {
    expect(validateBomLines(good)).toEqual([]);
  });

  it("rejects a blend that does not add to 100", () => {
    const bad = good.map((l) => (l.kind === "RESIN" ? { ...l, pct: 85 } : l));
    expect(validateBomLines(bad)[0]).toMatch(/100%.*currently 90%/);
  });

  it("tolerates rounding noise but not a real gap", () => {
    const ok = [{ itemId: "pp", kind: "RESIN" as const, pct: 99.995 }, { itemId: "mb", kind: "MASTERBATCH" as const, pct: 0.0 + 0.005 }];
    expect(validateBomLines(ok)).toEqual([]);
  });

  it("keeps regrind out of the default BOM", () => {
    expect(validateBomLines([...good, { itemId: "rg", kind: "REGRIND", pct: 5 }]).join()).toMatch(/Regrind isn't part of the default BOM/);
  });

  it("requires a resin line and positive quantities", () => {
    expect(validateBomLines([{ itemId: "mb", kind: "MASTERBATCH", pct: 100 }])).toContain("A BOM needs at least one resin line.");
    expect(validateBomLines([...good.slice(0, 2), { itemId: "i", kind: "BOP", qtyPerPart: 0 }]).join()).toMatch(/quantity per part/);
    expect(validateBomLines([])).toEqual(["Add at least one material line."]);
  });

  it("flags a repeated item", () => {
    expect(validateBomLines([...good, { itemId: "pp", kind: "BOP", qtyPerPart: 1 }]).join()).toMatch(/more than one line/);
  });
});

describe("alternates", () => {
  it("lets regrind stand in for a resin within its % and its grade's limit", () => {
    const rg = (maxPct: number) => [{ kind: "REGRIND" as const, forItemId: "pp", itemId: "rg", maxPct }];
    expect(validateAlternates(good, rg(20), () => 25)).toEqual([]);
    expect(validateAlternates(good, rg(30), () => 25).join()).toMatch(/more than this grade allows \(25%\)/);
    expect(validateAlternates(good, [{ kind: "REGRIND", forItemId: "mb", itemId: "rg", maxPct: 2 }]).join()).toMatch(/only stand in for a resin/);
    expect(validateAlternates(good, [{ kind: "GRADE", forItemId: "nope", gradeId: "g" }]).join()).toMatch(/isn't in the BOM/);
  });

  it("turns an old regrind line into an alternate of the main resin", () => {
    const old: BomLineInput[] = [{ itemId: "pp", kind: "RESIN", pct: 70 }, { itemId: "mb", kind: "MASTERBATCH", pct: 5 }, { itemId: "rg", kind: "REGRIND", pct: 25 }];
    expect(splitRegrind(old)).toEqual({
      lines: [{ itemId: "pp", kind: "RESIN", pct: 95 }, { itemId: "mb", kind: "MASTERBATCH", pct: 5 }],
      alternates: [{ kind: "REGRIND", forItemId: "pp", itemId: "rg", maxPct: 25 }],
    });
  });
});

describe("expectedConsumption", () => {
  // 4 cavities × 10 g parts + 8 g runner = 48 g per shot; 1000 shots = 48 kg through the machine.
  const base = { lines: good, cavities: 4, partWeightG: 10, runnerWeightG: 8, shots: 1000, goodParts: 3900, rejectParts: 50 };
  const by = (r: ReturnType<typeof expectedConsumption>, id: string) => r.find((x) => x.itemId === id)!.expectedQty;

  it("splits the material through the machine by blend percentage", () => {
    const r = expectedConsumption(base);
    expect(by(r, "pp")).toBeCloseTo(45.6, 4); // 95% of 48 kg
    expect(by(r, "mb")).toBeCloseTo(2.4, 4);
  });

  it("counts inserts on good + rejected parts and packaging on good parts only", () => {
    const r = expectedConsumption(base);
    expect(by(r, "insert")).toBe(2 * (3900 + 50));
    expect(by(r, "box")).toBeCloseTo(39, 4);
  });

  it("scales linearly with shots", () => {
    const double = expectedConsumption({ ...base, shots: 2000, goodParts: 7800, rejectParts: 100 });
    expect(by(double, "pp")).toBeCloseTo(91.2, 4);
  });
});

describe("runnerKg", () => {
  it("converts per-shot grams to kg for the run", () => expect(runnerKg(1000, 8)).toBe(8));
  it("is zero for a runnerless (hot-runner) mould", () => expect(runnerKg(1000, 0)).toBe(0));
});

describe("validateBooking", () => {
  it("accepts parts within shots × cavities", () => {
    expect(validateBooking({ shots: 1000, goodParts: 3900, rejectParts: 100, cavities: 4 })).toEqual([]);
  });
  it("rejects more parts than the mould can make", () => {
    expect(validateBooking({ shots: 1000, goodParts: 3950, rejectParts: 100, cavities: 4 })[0]).toMatch(/exceed.*4000/);
  });
  it("rejects zero shots, negatives and fractions", () => {
    expect(validateBooking({ shots: 0, goodParts: 0, rejectParts: 0, cavities: 4 })).not.toEqual([]);
    expect(validateBooking({ shots: 10, goodParts: -1, rejectParts: 0, cavities: 4 })).not.toEqual([]);
    expect(validateBooking({ shots: 1.5, goodParts: 1, rejectParts: 0, cavities: 4 })).not.toEqual([]);
  });
});

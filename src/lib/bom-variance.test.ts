import { describe, expect, it } from "vitest";
import { varianceRows, type VarBomLine, type VarItem } from "./bom-variance";

const line = (itemId: string, kind: VarBomLine["kind"], pct: number | null, qtyPerPart: number | null = null, forItemId?: string): VarBomLine => ({ itemId, code: itemId, name: itemId, uom: kind === "BOP" ? "Nos" : "kg", kind, pct, qtyPerPart, forItemId });
// RM 98% + MB 2%; regrind may replace up to 20% of the shot weight, out of RM.
const lines = [line("RM", "RESIN", 98), line("MB", "MASTERBATCH", 2), line("INS", "BOP", null, 2), line("RG", "REGRIND", 20, null, "RM")];
const m = (o: Record<string, number>) => new Map(Object.entries(o));

describe("varianceRows", () => {
  it("is on the BOM within the tolerance and flags more or less beyond it", () => {
    const { rows } = varianceRows(lines, m({ RM: 98, MB: 2, INS: 200 }), m({ RM: 99, MB: 3, INS: 180 }), new Map(), new Map());
    expect(Object.fromEntries(rows.map((r) => [r.itemId, r.flag]))).toEqual({ RM: null, RG: null, MB: "over", INS: "under" });
    expect(rows.find((r) => r.itemId === "INS")).toMatchObject({ bom: "2 Nos / part", diff: -20, diffPct: -10 });
  });

  it("counts regrind that went in place of the resin towards the resin", () => {
    const { rows, regrind } = varianceRows(lines, m({ RM: 98 }), m({ RM: 80, RG: 18 }), new Map(), new Map());
    expect(rows.find((r) => r.itemId === "RM")).toMatchObject({ used: 80, inPlace: 18, diff: 0, flag: null });
    expect(rows.find((r) => r.itemId === "RG")).toMatchObject({ bom: "Up to 20% for RM", flag: null });
    expect(regrind).toEqual({ allowedPct: 20.4, usedPct: 18.4, over: false });
  });

  it("calls less than one whole piece off the ideal on the BOM", () => {
    const box = line("BOX", "PACKAGING", null, 0.02); box.uom = "NOS";
    const { rows } = varianceRows([box], m({ BOX: 16.2 }), m({ BOX: 17 }), new Map(), new Map());
    expect(rows[0].flag).toBeNull();
  });

  it("flags regrind over the BOM's share of the blend, counted by what went out", () => {
    const { rows, regrind } = varianceRows(lines, m({ RM: 98 }), m({ RM: 58, RG: 40 }), new Map(), new Map());
    expect(regrind).toEqual({ allowedPct: 20.4, usedPct: 40.8, over: true });
    expect(rows.find((r) => r.itemId === "RG")?.flag).toBe("regrind-over");
  });

  it("lists material issued for the part that isn't in its BOM, and keeps unlinked issues apart", () => {
    const alt: VarItem = { itemId: "ALT", code: "ALT", name: "Other material", uom: "kg" };
    const { rows } = varianceRows(lines, m({ RM: 78 }), m({ RM: 70, ALT: 8 }), m({ RM: 5 }), new Map([["ALT", alt]]));
    expect(rows.find((r) => r.itemId === "ALT")).toMatchObject({ kind: "OFF_BOM", flag: "off-bom", used: 8 });
    expect(rows.find((r) => r.itemId === "RM")).toMatchObject({ used: 70, unlinked: 5 });
    const later = varianceRows(lines, m({ RM: 78 }), m({ RM: 78 }), new Map(), new Map(), m({ RM: 200 }));
    expect(later.rows.find((r) => r.itemId === "RM")).toMatchObject({ used: 78, waiting: 200, flag: null });
  });
});

import { describe, expect, it } from "vitest";
import { buildStoreKpis, materialBars, materialFor, poBars, type PoLineIn } from "./store-home";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("material a plan needs", () => {
  it("weighs the blend with the runner share, and counts inserts and packing per part", () => {
    const m = materialFor({
      cavities: 2, partWeightG: 100, runnerWeightG: 20,
      lines: [
        { itemId: "resin", kind: "RESIN", pct: 98, qtyPerPart: null },
        { itemId: "mb", kind: "MASTERBATCH", pct: 2, qtyPerPart: null },
        { itemId: "insert", kind: "BOP", pct: null, qtyPerPart: 2 },
      ],
    }, 100);
    // 50 shots x (2 x 100 g + 20 g) = 11 kg
    expect(m.get("resin")).toBeCloseTo(10.78);
    expect(m.get("mb")).toBeCloseTo(0.22);
    expect(m.get("insert")).toBe(200);
    expect(materialFor({ cavities: 1, partWeightG: 10, runnerWeightG: 0, lines: [] }, 0).size).toBe(0);
  });
});

describe("store incharge KPIs", () => {
  const base = { wipPos: 0, mrToIssue: 0, slipsOut: 0, staging: { qc: 0, store: 0, rejected: 0 } };

  it("counts RM at or under ROP now and after today's plan, and flags what needs the store", () => {
    const k = buildStoreKpis({
      ...base,
      rm: [
        { itemId: "a", uom: "KG", onHand: 100, minStock: 10, reorderPoint: 50 }, // fine now, under ROP after today's 60
        { itemId: "b", uom: "KG", onHand: 5, minStock: 10, reorderPoint: 20 },   // below Min
        { itemId: "c", uom: "PCS", onHand: 500, minStock: 0, reorderPoint: 100 },
        { itemId: "d", uom: "KG", onHand: 300, minStock: 0, reorderPoint: 100 },
      ],
      todayNeed: new Map([["a", 60]]),
      wipPos: 2, mrToIssue: 3, staging: { qc: 1, store: 2, rejected: 0 },
    });
    const by = Object.fromEntries(k.map((t) => [t.key, t]));
    expect(k.map((t) => t.key)).toEqual(["rm-stock", "rm-after-today", "wip-release", "mr", "slips", "staging"]);
    expect(by["rm-stock"]).toMatchObject({ value: "25%", tone: "danger", needsYou: true });
    expect(by["rm-stock"].sub).toBe("1 of 4 items · 1 below min · 405 kg on hand");
    expect(by["rm-stock"].href).toBe("/stock?store=rm&status=RED");
    expect(by["rm-after-today"]).toMatchObject({ value: "50%", needsYou: true });
    expect(by["rm-after-today"].sub).toBe("2 items under ROP · +1 item vs now");
    expect(by["wip-release"]).toMatchObject({ value: "2", needsYou: true });
    expect(by.mr).toMatchObject({ value: "3", needsYou: true });
    expect(by.staging).toMatchObject({ value: "3", needsYou: true });
    expect(by.staging.sub).toBe("2 to count & store · 1 waiting QC");
  });

  it("says how urgent each tile is, store by store", () => {
    const k = buildStoreKpis({
      ...base, rm: [], todayNeed: new Map(), mrToIssue: 2, mrOldestMin: 42, slipsOut: 2, slipsOutBy: [{ label: "RM", n: 3 }, { label: "BOP", n: 1 }],
      staging: { qc: 10, store: 8, rejected: 0 }, stagingBy: [{ key: "rm", label: "RM", n: 11 }, { key: "regrind", label: "Regrind", n: 4 }, { key: "wip", label: "WIP", n: 3 }], stagingLate: 6,
    });
    const by = Object.fromEntries(k.map((t) => [t.key, t]));
    expect(by.mr.sub).toBe("For the production line · oldest 42 min");
    expect(by.slips.sub).toBe("3 RM · 1 BOP · to check & put away");
    expect(by.staging.sub).toBe("11 RM · 4 Regrind · 3 WIP · 6 waiting > 1 day");
    expect(by.staging.href).toBe("/stock?store=rm&view=staging");
  });

  it("is all green when nothing waits", () => {
    const k = buildStoreKpis({ ...base, rm: [{ itemId: "a", uom: "KG", onHand: 100, minStock: 0, reorderPoint: 10 }], todayNeed: new Map() });
    expect(k.every((t) => !t.needsYou)).toBe(true);
    expect(k.find((t) => t.key === "rm-after-today")!.sub).toBe("Nothing on today's machine plan");
  });
});

describe("store stock cards", () => {
  const line = (poKey: string, part: string, due: string, toShip: number): PoLineIn =>
    ({ poKey, poLabel: poKey, customer: "Acme", partId: part, partCode: part.toUpperCase(), due: d(due), toShip });

  it("credits FG, then WIP, then the plan to POs oldest-due first, and counts POs waiting on WIP", () => {
    const r = poBars(
      [line("PO-2", "p1", "2026-12-22", 100), line("PO-1", "p1", "2026-12-20", 100), line("PO-3", "p2", "2026-12-21", 50)],
      { fg: new Map([["p1", 150]]), wip: new Map([["p1", 30], ["p2", 50]]), planned: new Map([["p1", 500]]) },
    );
    // Shortest first: PO-2 is 20 short; the rest by due date.
    expect(r.fg.map((b) => [b.label, b.have, b.coming, b.need])).toEqual([["PO-2", 50, 30, 100], ["PO-1", 100, 0, 100], ["PO-3", 0, 50, 50]]);
    expect(r).toMatchObject({ due: 3, fgShort: 1, wipShort: 0 });
    expect(r.wip.map((b) => [b.label, b.have, b.coming])).toEqual([["PO-1", 100, 0], ["PO-3", 50, 0], ["PO-2", 80, 20]]);
    expect(r.posToRelease).toBe(2); // PO-3 and PO-2 wait on parts in WIP
  });

  it("lists materials the plan needs, tightest first, with raised POs as coming", () => {
    const bars = materialBars([
      { itemId: "a", code: "A", name: "Resin A", uom: "KG", onHand: 900, onOrder: 0, need: 1000, forParts: ["P1"] },
      { itemId: "b", code: "B", name: "Resin B", uom: "KG", onHand: 100, onOrder: 500, need: 1000, forParts: ["P1", "P2", "P3"] },
      { itemId: "c", code: "C", name: "Unused", uom: "KG", onHand: 0, onOrder: 0, need: 0, forParts: [] },
    ]);
    expect(bars.map((b) => [b.label, b.have, b.coming])).toEqual([["B", 100, 500], ["A", 900, 0]]);
    expect(bars[0].sub).toBe("Resin B · for P1, P2 +1");
  });
});

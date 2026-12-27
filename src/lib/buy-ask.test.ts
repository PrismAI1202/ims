import { describe, expect, it } from "vitest";
import { whatToAsk } from "./buy-ask";
import { freeStock, type PlanMaterials } from "./plan-materials";

// Two parts take one clip each; there are 100 in the stores.
const bom = { cavities: 1, partWeightG: 10, runnerWeightG: 0, lines: [{ itemId: "clip", code: "BOP-1", name: "Clip", category: "BOP", kind: "BOP" as const, uom: "NOS", pct: null, qtyPerPart: 1, packSize: null }] };
const mat = (over: Partial<PlanMaterials> = {}): PlanMaterials => ({ stock: { clip: 100 }, incoming: {}, waiting: {}, asked: {}, boms: { a: bom, b: bom }, ...over });
const jobs = [{ fgItemId: "a", qty: 500 }, { fgItemId: "b", qty: 300 }]; // a is due first
const ask = (id: string, qty: number, m: PlanMaterials) => whatToAsk(id, qty, jobs, freeStock([], m, 0), m)[0];
const asked = (qty: number) => ({ clip: [{ po: "BR-1", supplier: "", qty, why: "asked" as const, due: null }] });

describe("whatToAsk", () => {
  it("asks for what stock and orders don't cover", () => {
    expect(ask("a", 500, mat())).toMatchObject({ need: 500, free: 100, coming: 0, others: 0, ask: 400 });
    expect(ask("a", 500, mat({ waiting: asked(250), buying: { a: 500 } }))).toMatchObject({ coming: 250, ask: 150 });
    expect(ask("a", 500, mat({ waiting: asked(400), buying: { a: 500 } })).ask).toBe(0);
  });
  it("leaves the stock to the part due first", () => {
    expect(ask("b", 300, mat())).toMatchObject({ others: 100, ask: 300 });
  });
  it("asks for the same total whichever part asks first", () => {
    // a first (400), then b
    expect(ask("b", 300, mat({ waiting: asked(400), buying: { a: 500 } })).ask).toBe(300);
    // b first (300), then a
    expect(ask("a", 500, mat({ waiting: asked(300), buying: { b: 300 } })).ask).toBe(400);
  });
  it("has nothing to ask for when there is enough", () => {
    expect(whatToAsk("a", 80, jobs, freeStock([], mat(), 0), mat())).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { assemblyState, leftWith, type AssemblyPart } from "./assembly-parts";

const part = (x: Partial<AssemblyPart> = {}): AssemblyPart => ({ itemId: "s", code: "SCREW", name: "Screw", uom: "NOS", category: "BOP", perPart: 4, packSize: null, ...x });

describe("parts for assembly", () => {
  it("lets no part be finished without its screws, and asks for what is missing", () => {
    expect(assemblyState([{ part: part(), have: 0, pending: 0 }], 100)).toMatchObject({ canFinish: 0, stage: "ask", parts: [{ need: 400, missing: 400, ask: 400 }] });
    expect(assemblyState([{ part: part(), have: 100, pending: 300 }], 100)).toMatchObject({ canFinish: 25, stage: "waiting", parts: [{ missing: 300, ask: 0 }] });
    expect(assemblyState([{ part: part(), have: 500, pending: 0 }], 100)).toMatchObject({ canFinish: 100, stage: "ready" });
  });
  it("goes by the material there is least of, and asks in whole packs", () => {
    const s = assemblyState([{ part: part(), have: 400, pending: 0 }, { part: part({ itemId: "c", perPart: 1, packSize: 250 }), have: 30, pending: 0 }], 100);
    expect([s.canFinish, s.stage, s.parts[1].ask]).toEqual([30, "ask", 250]);
  });
  it("has nothing to wait for when the BOM adds nothing", () => expect(assemblyState([], 100)).toEqual({ parts: [], canFinish: 100, stage: "ready" }));
  it("doesn't let parts assembled before anything was tracked use up what is given later", () => {
    expect(leftWith([{ at: 1, qty: -400 }, { at: 2, qty: 100 }, { at: 3, qty: -40 }])).toBe(60);
  });
});

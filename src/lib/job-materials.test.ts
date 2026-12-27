import { describe, expect, it } from "vitest";
import type { BomSpec } from "./bom-need";
import { askLimit, jobNeed, leftOut, toCome, type JobRequest } from "./job-materials";

// 1,000 parts = 1,000 shots x 50 g = 50 kg of resin (25 kg sacks) and 1,000 clips
const bom: BomSpec = {
  cavities: 1, partWeightG: 50, runnerWeightG: 0,
  lines: [
    { itemId: "pp", code: "RM-PP", name: "PP", category: "RM_RESIN", kind: "RESIN", uom: "KG", pct: 100, qtyPerPart: null, packSize: 25 },
    { itemId: "clip", code: "CLIP", name: "Clip", category: "BOP", kind: "BOP", uom: "NOS", pct: null, qtyPerPart: 1, packSize: null },
  ],
};
const req = (o: Partial<JobRequest> & { pp?: number; clip?: number; gave?: number }): JobRequest => ({
  id: "r", number: "MR-1", status: "OPEN", parts: 1200, jobQty: 1200,
  lines: [{ itemId: "pp", qty: o.pp ?? 75, issued: o.gave ?? 0 }, { itemId: "clip", qty: o.clip ?? 1200, issued: 0 }], ...o,
});
const asks = (n: ReturnType<typeof jobNeed>) => n.lines.map((l) => l.ask);

describe("jobNeed", () => {
  it("asks for what is left to make, in whole sacks", () => {
    const n = jobNeed(bom, 2000, 1200, []);
    expect(n).toMatchObject({ state: "ask", parts: 1200, change: 0 });
    expect(n.lines.map((l) => [l.need, l.ask, l.packs])).toEqual([[60, 75, 3], [1200, 1200, null]]);
  });
  it("asks for nothing more once asked, even as the job runs", () => {
    const n = jobNeed(bom, 2000, 400, [req({ jobQty: 2000 })]);
    expect(n).toMatchObject({ state: "waiting", parts: 1200 });
    expect(asks(n)).toEqual([0, 0]);
  });
  it("asks only for the difference when the planner adds parts, counting the rest of an opened sack", () => {
    const small = jobNeed(bom, 1400, 1400, [req({})]); // 70 kg, and 75 were asked for
    expect(small).toMatchObject({ state: "more", change: 200 });
    expect(asks(small)).toEqual([0, 200]);
    expect(asks(jobNeed(bom, 1700, 1700, [req({})]))).toEqual([25, 500]); // 85 kg
  });
  it("doesn't put back what was left out on purpose", () => {
    const n = jobNeed(bom, 1200, 1200, [req({ pp: 25, clip: 0 })]);
    expect(n.state).toBe("waiting");
    expect(n.lines.map(askLimit)).toEqual([50, 1200]);
  });
  it("says so when the planner takes parts off", () => {
    expect(jobNeed(bom, 1000, 1000, [req({})])).toMatchObject({ state: "waiting", change: -200, parts: 1000 });
  });
  it("follows what the store has given", () => {
    const part = jobNeed(bom, 1200, 1200, [req({ status: "PARTIAL", gave: 50 })]);
    expect(part.state).toBe("part");
    expect(part.lines.map(toCome)).toEqual([25, 1200]);
    expect(jobNeed(bom, 1200, 1200, [req({ status: "ISSUED" })]).state).toBe("given");
  });
});

describe("leftOut", () => {
  const issues = [{ id: "a", slip: "S1", machineId: "m1", qty: 100 }, { id: "b", slip: "S2", machineId: "m2", qty: 50 }, { id: "c", slip: "S3", machineId: "m1", qty: 4 }];
  it("never shows more on a slip than it gave", () => {
    expect(Object.fromEntries(leftOut(issues, [], []))).toEqual({ a: 100, b: 50, c: 4 });
  });
  it("takes use off the machine's own slips, and a return off its slip", () => {
    expect(Object.fromEntries(leftOut(issues, [{ machineId: "m2", qty: 30 }, { machineId: "m1", qty: 60 }], [{ slip: "S3", qty: 3 }, { slip: null, qty: 10 }]))).toEqual({ a: 30, b: 20, c: 1 });
  });
  it("keeps the total right when a machine used another's material", () => {
    expect([...leftOut(issues, [{ machineId: "m2", qty: 80 }], []).values()].reduce((a, b) => a + b)).toBe(74);
  });
});

import { describe, expect, it } from "vitest";
import type { BomSpec } from "./bom-need";
import { askLimit, jobNeed, leftOut, neededFor, toCome, toReturn, type JobRequest } from "./job-materials";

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
    expect(n.lines.map((l) => askLimit(l))).toEqual([50, 1200]);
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

describe("toReturn", () => {
  const given = (returned: number) => [{ id: "a", qty: 40, left: 40 - returned, returned }];
  it("is what went out beyond the need, less what came back", () => {
    expect(toReturn({ issues: given(0), needed: 35 }).get("a")).toBe(5);
    expect(toReturn({ issues: given(3), needed: 35 }).get("a")).toBe(2);
    expect(toReturn({ issues: given(8), needed: 35 }).get("a")).toBe(0);
  });
  it("comes off the last issue first, and never more than is still out on it", () => {
    const issues = [{ id: "a", qty: 50, left: 30, returned: 0 }, { id: "b", qty: 25, left: 10, returned: 0 }];
    expect(Object.fromEntries(toReturn({ issues, needed: 60 }))).toEqual({ a: 5, b: 10 });
  });
});

describe("neededFor", () => {
  const x = { need: 35, asked: 40, askedExtra: 0, used: 0, closed: false, made: 0 };
  it("is the BOM's need, plus what was asked for as extra, and never less than was used", () => {
    expect(neededFor(x)).toBe(35);
    expect(neededFor({ ...x, askedExtra: 4 })).toBe(39);
    expect(neededFor({ ...x, used: 38 })).toBe(38);
  });
  it("adds assembly and packing, which are never booked as used", () => {
    expect(neededFor({ ...x, later: 10 })).toBe(45);
    expect(neededFor({ ...x, later: 10, closed: true, used: 33, made: 30 })).toBe(43); // on the BOM for moulding too
    expect(neededFor({ ...x, need: 0, later: 10, closed: true, used: 4, made: 30 })).toBe(10);
  });
  it("is what was asked for when the BOM can't say", () => expect(neededFor({ ...x, need: null })).toBe(40));
  it("is what was used once the job is closed, else the need of the parts made", () => {
    expect(neededFor({ ...x, closed: true, used: 20, made: 30 })).toBe(20);
    expect(neededFor({ ...x, closed: true, made: 30 })).toBe(35);
    expect(neededFor({ ...x, closed: true })).toBe(0);
    // Packing is still being used after the job closes: a first box packed doesn't mean the rest is to come back.
    expect(neededFor({ ...x, closed: true, used: 20, made: 30, counted: true })).toBe(35);
    // Used while packing counts towards the packing need, not on top of it.
    expect(neededFor({ ...x, need: 0, later: 10, closed: true, used: 4, made: 30, counted: true })).toBe(10);
    expect(neededFor({ ...x, need: 0, later: 10, closed: true, used: 12, made: 30, counted: true })).toBe(12);
  });
});

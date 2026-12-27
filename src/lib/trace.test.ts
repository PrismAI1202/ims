import { describe, expect, it } from "vitest";
import { creditShipments, flowOf, groupAt, isSearchFor, resolveStages, STAGE_GROUPS, stageParam, STAGES, statusLine, traceHref } from "./trace";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("resolveStages", () => {
  it("marks what comes next, and a stage that was passed without a record", () => {
    expect(resolveStages(["todo", "done", "todo", "done", "todo", "todo"])).toEqual(["gap", "done", "gap", "done", "next", "todo"]);
  });
  it("has no next stage while one is in progress", () => {
    expect(resolveStages(["done", "active", "todo"])).toEqual(["done", "active", "todo"]);
  });
  it("starts at the first stage when nothing has happened", () => {
    expect(resolveStages(["todo", "todo"])).toEqual(["next", "todo"]);
  });
  it("says where it stands", () => {
    expect(statusLine(["done", "gap", "done", "next"])).toBe("Stage 3 of 4 done · Material receipt & IQC");
    expect(statusLine(["done", "active", "todo"])).toBe("Stage 2 of 3 in progress · Production plan");
  });
});

describe("creditShipments", () => {
  const lines = [
    { id: "late", due: d("2026-12-20"), createdAt: d("2026-12-01"), shipped: 50 },
    { id: "early", due: d("2026-12-10"), createdAt: d("2026-12-02"), shipped: 100 },
    { id: "open", due: d("2026-12-30"), createdAt: d("2026-12-02"), shipped: 0 },
  ];
  it("credits loads to the oldest due line first, splitting one across two lines", () => {
    const got = creditShipments(lines, [{ id: "dc2", at: d("2026-12-12"), qty: 90 }, { id: "dc1", at: d("2026-12-09"), qty: 60 }]);
    expect(got.get("early")).toEqual(["dc1", "dc2"]);
    expect(got.get("late")).toEqual(["dc2"]);
    expect(got.has("open")).toBe(false);
  });
});

describe("traceHref", () => {
  it("escapes the code and leaves out what is empty", () => {
    expect(traceHref("PO 1/W2", { part: "FG-1", lot: undefined })).toBe("/trace?q=PO+1%2FW2&part=FG-1");
  });
});

describe("stage groups", () => {
  it("puts every stage in exactly one group", () => { expect(STAGES.map((_, i) => STAGE_GROUPS.filter((g) => i >= g.from && i <= g.to).length)).toEqual(STAGES.map(() => 1)); expect([0, 2, 5, 11].map(groupAt)).toEqual([0, 1, 2, 3]); });
  it("reads the stage from the address", () => { expect(["0", "11", "12", "x", "-1", "", null, "1.5"].map((x) => stageParam(x))).toEqual([0, 11, null, null, null, null, null, null]); });
});
describe("flowOf", () => {
  const f = (x: Parameters<typeof flowOf>[0]) => flowOf(x).map((p) => [p.key, p.qty]);
  it("adds up to what was made", () => { expect(f({ made: 10000, rejected: 600, shipped: 0, inFg: 9400, here: 9400 })).toEqual([["store", 9400], ["rejected", 600]]); });
  it("splits shipped, stored and in process", () => { expect(f({ made: 1000, rejected: 50, shipped: 400, inFg: 300, here: 550 })).toEqual([["shipped", 400], ["store", 300], ["process", 250], ["rejected", 50]]); });
  it("shows what the records don't explain", () => { expect(f({ made: 100, rejected: 10, shipped: 0, inFg: 80, here: 80 })).toEqual([["store", 80], ["rejected", 10], ["other", 10]]); });
  it("is empty before a run", () => { expect(flowOf({ made: 0, rejected: 0, shipped: 0, inFg: 0, here: 0 })).toEqual([]); });
  it("knows the start cards", () => { expect(["finished", "toString", null].map(isSearchFor)).toEqual([true, false, false]); });
});

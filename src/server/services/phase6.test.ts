import { describe, expect, it } from "vitest";
import { groupWarning, rankGrades } from "./equivalents";
import { PM_CHECKS, pmStatus, validatePm } from "./maintenance";
import { mondayOf } from "./planning";
import { validateDowntime } from "./downtime";
import { bucketKeys } from "./metrics";

describe("pmStatus", () => {
  it("is OK well before the interval, due soon in the last stretch, overdue past it", () => {
    expect(pmStatus(320000, 300000, 50000)).toMatchObject({ left: 30000, state: "OK" });
    expect(pmStatus(340000, 300000, 50000)).toMatchObject({ left: 10000, state: "DUE_SOON" });
    expect(pmStatus(412880, 350000, 50000)).toMatchObject({ left: -12880, state: "OVERDUE" });
  });
  it("overdue exactly when the PM shot count is reached", () => {
    expect(pmStatus(350000, 300000, 50000).state).toBe("OVERDUE");
  });
});

describe("validatePm", () => {
  it("needs every step ticked and a photo", () => {
    expect(validatePm({ checks: [...PM_CHECKS].slice(0, 3), photoRef: "x" })).toMatch(/3 of 5/);
    expect(validatePm({ checks: [...PM_CHECKS], photoRef: undefined })).toMatch(/photo/);
    expect(validatePm({ checks: [...PM_CHECKS], photoRef: "file:1" })).toBeNull();
  });
});

describe("equivalent groups", () => {
  it("warns about single sourcing and missing approvals", () => {
    expect(groupWarning(0, 0)).toMatch(/No grades/);
    expect(groupWarning(0, 1)).toMatch(/approved/);
    expect(groupWarning(1, 0)).toMatch(/Single source/);
    expect(groupWarning(2, 0)).toBe("");
  });
  it("ranks only approved grades, in priority order, with pending ones after", () => {
    const r = rankGrades([
      { id: "c", status: "PENDING_QA", priority: 5 }, { id: "b", status: "APPROVED", priority: 20 },
      { id: "a", status: "APPROVED", priority: 10 }, { id: "d", status: "REJECTED", priority: 1 },
    ]);
    expect(r.map((g) => [g.id, g.rank])).toEqual([["a", 1], ["b", 2], ["c", null], ["d", null]]);
  });
});

describe("planning maths", () => { // job times are tested in src/lib/machine-plan.test.ts
  it("finds the Monday of a week", () => {
    expect(mondayOf(new Date("2026-10-25T10:00:00Z")).toISOString().slice(0, 10)).toBe("2026-10-19"); // from a Sunday
  });
});

describe("validateDowntime", () => {
  const today = new Date("2026-10-25T12:00:00Z");
  it("accepts a normal stop and rejects bad ones", () => {
    expect(validateDowntime({ minutes: 45, day: "2026-10-24" }, 480, today)).toBeNull();
    expect(validateDowntime({ minutes: 0, day: "2026-10-24" }, 480, today)).toMatch(/whole minutes/);
    expect(validateDowntime({ minutes: 600, day: "2026-10-24" }, 480, today)).toMatch(/480-minute/);
    expect(validateDowntime({ minutes: 30, day: "2026-10-30" }, 480, today)).toMatch(/future/);
  });
});

describe("bucketKeys", () => {
  const now = new Date("2026-10-25T09:00:00Z");
  it("gives seven days ending today", () => {
    const b = bucketKeys("daily", now);
    expect(b.keys).toHaveLength(7);
    expect(b.keys[6]).toBe("2026-10-25");
    expect(b.labels[6]).toBe("Sun 25");
  });
  it("gives eight Monday-keyed weeks and six months", () => {
    const w = bucketKeys("weekly", now);
    expect(w.keys[7]).toBe("2026-10-19");
    expect(w.keys).toHaveLength(8);
    expect(w.keyOf("2026-10-25")).toBe("2026-10-19");
    const m = bucketKeys("monthly", now);
    expect(m.keys).toEqual(["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]);
    expect(m.labels[5]).toBe("Oct");
  });
});

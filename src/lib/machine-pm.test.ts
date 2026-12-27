import { describe, expect, it } from "vitest";
import { DEFAULT_MACHINE_PM_CHECKS, hoursBetween, machinePmStatus, pmChecksOf } from "./machine-pm";

const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 30, 6);

describe("machine PM", () => {
  it("is due at whichever comes first, days or running hours", () => {
    const plan = { everyDays: 30, everyHours: 500 };
    expect(machinePmStatus(plan, NOW - 10 * DAY, 100, NOW)).toMatchObject({ state: "OK", daysLeft: 20, hoursLeft: 400, text: "Due in 20 days or in 400 run h, whichever first" });
    expect(machinePmStatus(plan, NOW - 27 * DAY, 100, NOW).state).toBe("DUE_SOON"); // 3 days left, within 15%
    expect(machinePmStatus(plan, NOW - 10 * DAY, 460, NOW).state).toBe("DUE_SOON"); // 40 h left
    expect(machinePmStatus(plan, NOW - 10 * DAY, 520, NOW)).toMatchObject({ state: "OVERDUE", text: "Overdue: 20 run h over" });
    expect(machinePmStatus({ everyDays: 30, everyHours: null }, NOW - 32 * DAY, 0, NOW)).toMatchObject({ state: "OVERDUE", text: "Overdue: 2 days over" });
  });
  it("has no state without a plan", () => {
    expect(machinePmStatus({ everyDays: null, everyHours: null }, null, 0, NOW)).toMatchObject({ state: "NONE", text: "No PM plan" });
  });
  it("counts only the running inside the window", () => {
    expect(hoursBetween([{ start: NOW - 5 * 3_600_000, end: NOW + 3_600_000 }, { start: NOW - 30 * DAY, end: NOW - 29 * DAY }], NOW - 10 * DAY, NOW)).toBe(5);
  });
  it("uses the machine's own checklist, else the standard one", () => {
    expect(pmChecksOf("Oil\n\n Filters ")).toEqual(["Oil", "Filters"]);
    expect(pmChecksOf(null)).toEqual([...DEFAULT_MACHINE_PM_CHECKS]);
  });
});

import { describe, expect, it } from "vitest";
import { cycleOf, perHourOf, runTimeProblem, secPerPartOf, showPerHour, showSec } from "./run-time";

describe("run time", () => {
  it("turns seconds per part into parts an hour and back", () => {
    expect(perHourOf(12)).toBe(300);
    expect(secPerPartOf(300)).toBe(12);
    expect(showSec(secPerPartOf(7))).toBe("514.29");
    expect(showPerHour(perHourOf(secPerPartOf(7)))).toBe("7");
    expect(showSec(0)).toBe("");
  });

  it("works the cycle out from the cavities", () => {
    expect(cycleOf(12, 4)).toBe(48);
  });

  it("refuses what can't be planned", () => {
    expect(runTimeProblem({ cavities: 4, secPerPart: 12, setupMin: null })).toBeNull();
    expect(runTimeProblem({ cavities: 0, secPerPart: 12, setupMin: null })?.fields).toEqual(["cavities"]);
    expect(runTimeProblem({ cavities: 2, secPerPart: 0, setupMin: 30 })?.fields).toContain("perHour");
    expect(runTimeProblem({ cavities: 8, secPerPart: 600, setupMin: 30 })?.message).toMatch(/more than an hour/);
    expect(runTimeProblem({ cavities: 1, secPerPart: 30, setupMin: 1.5 })?.fields).toEqual(["setupMin"]);
  });
});

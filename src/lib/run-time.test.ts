import { describe, expect, it } from "vitest";
import { cycleOf, perHourOf, ratesOf, ratesText, runTimeProblem, secPerPartOf, showPerHour, showSec } from "./run-time";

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

describe("parts per hour by machine", () => {
  const m = { cavities: 2, idealCycleSec: 24, runTimes: [{ cycleSec: 18, machine: { code: "M-10" } }, { cycleSec: 20, machine: { code: "M-2" } }] };
  it("lists any machine first, then each machine with its own time", () => {
    expect(ratesOf(m)).toEqual([{ machine: null, perHour: 300 }, { machine: "M-2", perHour: 360 }, { machine: "M-10", perHour: 400 }]);
    expect(ratesText(ratesOf(m))).toBe("300 an hour on any machine · M-2: 360 · M-10: 400");
  });
  it("says only the machines when the mould has no time of its own, and nothing when none is set", () => {
    expect(ratesText(ratesOf({ ...m, idealCycleSec: null }))).toBe("M-2: 360 an hour · M-10: 400");
    expect(ratesText(ratesOf({ cavities: 2, idealCycleSec: null }))).toBe("");
  });
});

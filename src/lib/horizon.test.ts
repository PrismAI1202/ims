import { describe, expect, it } from "vitest";
import { horizonPresets, nextMonthDays } from "./horizon";

const days = (iso: string) => nextMonthDays(new Date(`${iso}T09:30:00Z`));

describe("Next month", () => {
  it("runs to the last day of the next calendar month", () => {
    expect(days("2026-12-27")).toBe(35); // 31 January
    expect(days("2026-01-31")).toBe(28); // 28 February, never skipped to March
    expect(days("2028-01-31")).toBe(29); // 29 February
    expect(days("2026-07-01")).toBe(61); // 31 August
  });
  it("always sits between the week and the quarter", () => {
    for (let i = 0; i < 800; i++) {
      const [w, m, q] = horizonPresets(new Date(Date.UTC(2026, 0, 1 + i))).map((p) => p.days);
      expect(w).toBeLessThan(m); expect(m).toBeLessThan(q);
    }
  });
});

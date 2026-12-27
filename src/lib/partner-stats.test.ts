import { describe, expect, it } from "vitest";
import { completionDates, median, onTimeRate, periodDays, usualDays, type LineTiming } from "./partner-stats";

const d = (s: string) => new Date(`${s}T09:00:00Z`);
const line = (ordered: string, due: string | null, done: string | null): LineTiming => ({ orderedAt: d(ordered), due: due ? d(due) : null, completedAt: done ? d(done) : null });

describe("usual delivery days", () => {
  it("takes the middle value, so one very late order does not move it", () => {
    expect(median([7, 8, 60])).toBe(8);
    expect(median([7, 8])).toBe(8);
    expect(median([])).toBeNull();
  });
  it("ignores orders that have not fully arrived", () => {
    expect(usualDays([line("2026-12-01", null, "2026-12-08"), line("2026-12-01", null, null)])).toEqual({ days: 7, deliveries: 1 });
  });
});

describe("on time", () => {
  const now = d("2026-12-19"), from = d("2026-11-19");
  it("counts an order still open past its date as late, and does not judge one due today", () => {
    expect(onTimeRate([
      line("2026-12-01", "2026-12-10", "2026-12-10"), // on the day
      line("2026-12-01", "2026-12-10", "2026-12-11"), // a day late
      line("2026-12-01", "2026-12-12", null), // never came
      line("2026-12-01", "2026-12-19", null), // due today
      line("2026-12-01", "2026-12-25", null), // not due
      line("2026-10-01", "2026-10-10", "2026-10-09"), // before the period
    ], from, now)).toEqual({ pct: 33, onTime: 1, due: 3 });
  });
  it("says nothing when nothing was due", () => expect(onTimeRate([], from, now).pct).toBeNull());
});

describe("when customer lines were completed", () => {
  const l = (id: string, due: string, qty: number, shipped: number) => ({ id, due: d(due), createdAt: d("2026-11-01"), qty, shipped });
  it("credits shipments to the oldest due line first", () => {
    const r = completionDates([l("b", "2026-12-08", 50, 50), l("a", "2026-12-01", 100, 100), l("c", "2026-12-15", 100, 20)],
      [{ at: d("2026-11-30"), qty: 60 }, { at: d("2026-12-02"), qty: 90 }, { at: d("2026-12-10"), qty: 20 }]);
    expect(r.get("a")).toEqual(d("2026-12-02"));
    expect(r.get("b")).toEqual(d("2026-12-02"));
    expect(r.has("c")).toBe(false); // only part shipped
  });
  it("skips lines nothing shipped against, and leaves out what the shipments can't explain", () => {
    const r = completionDates([l("a", "2026-12-01", 10, 0), l("b", "2026-12-02", 10, 10), l("c", "2026-12-03", 10, 10)], [{ at: d("2026-12-02"), qty: 10 }]);
    expect([...r.keys()]).toEqual(["b"]);
  });
});

it("reads the period filter safely", () => {
  expect([undefined, "", "45", "-3", "abc", "99999"].map(periodDays)).toEqual([30, 30, 45, 30, 30, 730]);
});

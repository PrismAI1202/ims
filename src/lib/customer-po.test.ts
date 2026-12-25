import { describe, expect, it } from "vitest";
import { checkGrid, demandFromGrid, deliveryDate, dueDatesOf, parseSchedule, rowsFromText, spreadEvenly, trimWeeks, weeksAfterClose, weeksToClose, type PoGrid } from "./customer-po";

const nulls = (n: number) => Array<null>(n).fill(null);

// What a copy of the customer's email table looks like: the merged "Week wise schedule" header splits over two rows.
const EMAIL = [
  "Material\tShort Text\tWeek wise schedule for the month of Dec- 26\tConfirmed Schedule of Dec- 26\tTentative Schedule Jan- 27",
  "Wk.1\tWk.2\tWk.3\tWk.4",
  "5011010\tALNGC WINDOW WINDING CAP BLACK\t3000\t3000\t3000\t3000\t12000\t12000",
  "5040250\tALNGC AIR EXTRACTOR COVER DG\t8,000\t8,000\t8,000\t8,000\t32,000\t32,000",
  "5051440\tMBUS CLUSTER FINISHER LHD MLDD EB\t125\t125\t125\t125\t500\t500",
  "",
].join("\r\n");

describe("rowsFromText", () => {
  it("splits pasted text into cells on tabs, trimming and dropping blank lines", () => {
    expect(rowsFromText("A\t b \tC\n\n1\t2")).toEqual([["A", "b", "C"], ["1", "2"]]);
  });
  it("falls back to runs of 2+ spaces when there are no tabs", () => {
    expect(rowsFromText("5011010   WINDOW CAP   3000  3000")).toEqual([["5011010", "WINDOW CAP", "3000", "3000"]]);
  });
});

describe("parseSchedule", () => {
  it("reads the customer's email table: 4 weeks, confirmed total and tentative next month", () => {
    const g = parseSchedule(rowsFromText(EMAIL));
    expect(g.weeks).toBe(4);
    expect(g.rows).toHaveLength(3);
    expect(g.rows[0]).toEqual({ code: "5011010", description: "ALNGC WINDOW WINDING CAP BLACK", weeks: [3000, 3000, 3000, 3000, ...nulls(8)], total: 12000, tentative: 12000 });
    expect(g.rows[1].weeks.slice(0, 4)).toEqual([8000, 8000, 8000, 8000]);
    expect(g.rows[1].total).toBe(32000);
  });

  it("reads our template: 5 weeks, total, tentative", () => {
    const g = parseSchedule([
      ["part_code", "description", "wk1", "wk2", "wk3", "wk4", "wk5", "total", "tentative_next_month"],
      ["PART-A", "Part A", "2500", "2500", "2500", "2500", "", "10000", ""],
    ]);
    expect(g.weeks).toBe(5);
    expect(g.rows[0]).toMatchObject({ code: "PART-A", weeks: [2500, 2500, 2500, 2500, ...nulls(8)], total: 10000, tentative: null });
  });

  it("without a header: 6+ numbers are weeks, then total, then tentative; 5 are 4 weeks and a total; fewer are weeks", () => {
    const g = parseSchedule([
      ["A1", "Part one", "1", "2", "3", "4", "10", "40"],
      ["A2", "Part two", "1", "1", "1", "1", "4"],
      ["A3", "Part three", "5", "5"],
    ]);
    expect(g.rows.map((r) => [r.weeks.slice(0, 4), r.total, r.tentative])).toEqual([
      [[1, 2, 3, 4], 10, 40],
      [[1, 1, 1, 1], 4, null],
      [[5, 5, null, null], null, null],
    ]);
  });

  it("keeps a row with only a total (to spread later), skips rows with no numbers at all", () => {
    const g = parseSchedule([["PART-B", "Part B", "", "", "", "", "2000"], ["Note: deliver with COA", "x"]]);
    expect(g.rows).toEqual([{ code: "PART-B", description: "Part B", weeks: nulls(12), total: 2000, tentative: null }]);
  });

  it("marks a cell that is not a whole number as NaN so review can flag it", () => {
    const g = parseSchedule([["P", "Part", "12.5", "abc", "3", "4"]]);
    expect(g.rows[0].weeks[0]).toBeNaN();
    expect(g.rows[0].weeks[1]).toBeNaN();
  });
});

describe("delivery week dates", () => {
  it("the last delivery week is due on the close date, each one before it a week earlier", () => {
    expect(dueDatesOf({ weeks: 4, rows: [] }, "2027-01-28")).toEqual(["2027-01-07", "2027-01-14", "2027-01-21", "2027-01-28"]);
    expect(deliveryDate("2027-01-05", 1, 2)).toBe("2026-12-29");
  });
  it("a planner's own date for a delivery week wins over the default", () => {
    const g: PoGrid = { weeks: 2, rows: [], dueDates: ["2026-12-12", null] };
    expect(dueDatesOf(g, "2026-12-31")).toEqual(["2026-12-12", "2026-12-31"]);
  });
  it("finds delivery weeks with a quantity due after the close date", () => {
    const g = { ...grid([row("A", [1, 0, 5])], 3), dueDates: ["2027-01-29", "2027-01-30", null] };
    expect(weeksAfterClose(g, "2027-01-28")).toEqual([1]);
  });
  it("drops the unused weeks at the end, keeping gaps and a row with only a total", () => {
    expect(trimWeeks(grid([row("A", [1, null, 3]), row("B", [1])], 12)).weeks).toBe(3);
    expect(trimWeeks(grid([row("A", [], 100)], 12)).weeks).toBe(4);
  });
});

describe("parseSchedule beyond 5 weeks", () => {
  it("reads up to 12 week columns from a header", () => {
    const head = ["code", "desc", ...Array.from({ length: 12 }, (_, i) => `Wk ${i + 1}`)];
    const g = parseSchedule([head, ["P", "Part", ...Array(12).fill("100")]]);
    expect(g.weeks).toBe(12);
    expect(g.rows[0].weeks).toEqual(Array(12).fill(100));
  });
});

describe("spreadEvenly", () => {
  it("splits a total across weeks in whole parts, the remainder going to the first weeks", () => {
    expect(spreadEvenly(10000, 4)).toEqual([2500, 2500, 2500, 2500]);
    expect(spreadEvenly(10002, 4)).toEqual([2501, 2501, 2500, 2500]);
    expect(spreadEvenly(2, 4)).toEqual([1, 1, 0, 0]);
  });
});

const grid = (rows: PoGrid["rows"], weeks = 4): PoGrid => ({ weeks, rows });
const row = (code: string, weeks: (number | null)[], total: number | null = null, tentative: number | null = null) =>
  ({ code, description: `${code} desc`, weeks: [...weeks, ...nulls(12 - weeks.length)], total, tentative });

describe("checkGrid", () => {
  const known = new Set(["A", "B"]);
  it("is ok when weeks add up to the total, or there is no total", () => {
    const c = checkGrid(grid([row("A", [1, 2, 3, 4], 10), row("B", [5, 5])]), known);
    expect(c.rows.map((r) => r.status)).toEqual(["ok", "ok"]);
    expect(c.blocking).toBe(0);
  });
  it("flags a total the weeks don't add up to, with the gap", () => {
    const c = checkGrid(grid([row("A", [1, 1, 1, 1], 10)]), known);
    expect(c.rows[0]).toMatchObject({ status: "error", message: "Weeks add up to 4, total says 10 (6 short)" });
    expect(c.blocking).toBe(1);
  });
  it("flags a total with no weeks yet, so it can be spread", () => {
    expect(checkGrid(grid([row("A", [], 2000)]), known).rows[0]).toMatchObject({ status: "error", message: "Spread the total of 2000 over the weeks" });
  });
  it("marks a code we don't have as a new product, which needs a BOM before the PO can be confirmed", () => {
    const c = checkGrid(grid([row("NEW-1", [10])]), known);
    expect(c.rows[0]).toMatchObject({ status: "new", message: "New product: it needs a BOM first" });
    expect(c.blocking).toBe(1);
    expect(checkGrid(grid([row("A", [10])]), known, new Set(["A"])).rows[0].status).toBe("nobom");
    expect(c.needBom).toEqual(["NEW-1"]);
  });
  it("blocks bad numbers, missing codes, repeated parts and an empty grid", () => {
    const c = checkGrid(grid([row("A", [NaN]), row("", [1]), row("B", [1]), row("B", [2])]), known);
    expect(c.rows.map((r) => r.status)).toEqual(["error", "error", "ok", "error"]);
    expect(c.rows[0].message).toBe("Quantities must be whole numbers");
    expect(c.rows[1].message).toBe("Part code is missing");
    expect(c.rows[3].message).toBe("B is already on row 3");
    expect(checkGrid(grid([]), known).blocking).toBe(1);
  });
  it("matches codes ignoring case and spaces at the ends", () => {
    expect(checkGrid(grid([row(" a ", [1])]), known).rows[0].status).toBe("ok");
  });
});

describe("demandFromGrid", () => {
  it("makes a firm line per week with a quantity, and a forecast line for tentative next month (1st of next month)", () => {
    const lines = demandFromGrid(grid([row("A", [3000, 0, 3000, null], 6000, 12000)]), "2026-12-28");
    expect(lines).toEqual([
      { code: "A", type: "FIRM", dueDate: "2026-12-07", qty: 3000 },
      { code: "A", type: "FIRM", dueDate: "2026-12-21", qty: 3000 },
      { code: "A", type: "FORECAST", dueDate: "2027-01-01", qty: 12000 },
    ]);
  });
});

describe("weeksToClose", () => {
  it("fits one delivery a week before the close date, the first at least a week after the PO", () => {
    expect(weeksToClose("2026-12-24", "2027-02-24")).toBe(8);
    expect(weeksToClose("2026-12-24", "2027-01-21")).toBe(4);
    expect(weeksToClose("2026-12-24", "2026-12-27")).toBe(1); // closes within a week: one delivery
    expect(weeksToClose("2026-12-24", "2027-12-24")).toBe(12); // no more columns than the grid has
    expect(weeksToClose("2026-12-24", "")).toBeNull();
  });
});

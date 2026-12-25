// New Customer PO: the grid the planner fills by pasting the customer's email table, uploading our template, or typing.
// Pure (no server imports): the browser uses it for the live review and the server re-checks with the same rules on save.

export const MAX_WEEKS = 12;

export interface PoGridRow {
  code: string;                 // our part code (the customer's material code is the same number)
  description: string;          // the part name: ours for a part we have, else the customer's text, which names the new product
  weeks: (number | null)[];     // always MAX_WEEKS long: delivery weeks 1..12, the last one in use due on the PO close date; NaN = not a whole number
  total: number | null;         // the customer's confirmed total, if given
  tentative: number | null;     // the tentative schedule for next month, if given (saved as forecast)
}
/** `weeks`: how many week columns are in use (1..12). `dueDates`: each column's due date (YYYY-MM-DD) when the planner changed it. */
export interface PoGrid { weeks: number; rows: PoGridRow[]; dueDates?: (string | null)[] }

export const emptyRow = (): PoGridRow => ({ code: "", description: "", weeks: Array(MAX_WEEKS).fill(null), total: null, tentative: null });

/** Pasted text to cells: tab-separated (what a copy from an email or Excel gives), else runs of 2+ spaces. Blank lines dropped. */
export function rowsFromText(text: string): string[][] {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim() !== "");
  const tabs = lines.some((l) => l.includes("\t"));
  return lines.map((l) => (tabs ? l.split("\t") : l.trim().split(/\s{2,}/)).map((c) => c.trim()));
}

/** A quantity cell: blank is null; "8,000" is 8000; anything not a whole number 0 or more is NaN (review flags it). */
export function parseQty(s: unknown): number | null {
  if (s === null || s === undefined) return null;
  if (typeof s === "number") return Number.isInteger(s) && s >= 0 ? s : NaN;
  const t = String(s).replace(/[,\s]/g, "");
  if (t === "" || t === "-") return null;
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

const isNumberCell = (s: string) => /^[\d,\s]+$/.test(s) && /\d/.test(s);
const hasLetter = (s: string) => /[a-z]/i.test(s);

/**
 * A data row: a code, a description with letters, then quantity cells, at least one of them a plain number. Header text that
 * merely contains digits ("Dec- 26", "wk1") never has a plain-number cell. Anything above the first data row is header.
 */
const isDataRow = (r: string[]) => !!r[0] && hasLetter(r[1] ?? "") && r.slice(2).some(isNumberCell);

/**
 * Reads the schedule out of table cells (pasted, or the rows of an uploaded sheet). The header, when there is one, says how many
 * week columns there are ("Wk.1".."Wk.5", "wk1".."wk5") and whether a confirmed/total and a tentative column follow them.
 * Without a header: 6+ numbers are weeks then total then tentative, 5 are four weeks and a total, fewer are all weeks.
 */
export function parseSchedule(cells: string[][]): PoGrid {
  const firstData = cells.findIndex(isDataRow);
  const header = (firstData > 0 ? cells.slice(0, firstData) : []).flat().join(" ").toLowerCase();
  const headerWeeks = (header.match(/\b(?:wk|week)\s*\.?\s*\d{1,2}\b/g) ?? []).length;
  const hasTotal = /confirmed|total/.test(header);
  const hasTentative = /tentative|next\s*month|forecast/.test(header);

  const rows: PoGridRow[] = [];
  let maxWeeks = 4;
  for (const r of firstData < 0 ? [] : cells.slice(firstData)) {
    if (!isDataRow(r)) continue;
    const nums = r.slice(2);
    while (nums.length && nums[nums.length - 1] === "") nums.pop();
    let w: number, total: string | undefined, tentative: string | undefined;
    if (headerWeeks) {
      w = Math.min(headerWeeks, MAX_WEEKS);
      total = hasTotal ? nums[w] : undefined;
      tentative = hasTentative ? nums[w + (hasTotal ? 1 : 0)] : undefined;
    } else if (nums.length >= 6) {
      w = Math.min(nums.length - 2, MAX_WEEKS); total = nums[nums.length - 2]; tentative = nums[nums.length - 1];
    } else if (nums.length === 5) {
      w = 4; total = nums[4];
    } else {
      w = nums.length;
    }
    const weeks = Array.from({ length: MAX_WEEKS }, (_, i) => (i < w ? parseQty(nums[i]) : null));
    const row = { code: r[0], description: r[1] ?? "", weeks, total: parseQty(total), tentative: parseQty(tentative) };
    if (row.weeks.every((x) => x === null) && row.total === null && row.tentative === null) continue;
    rows.push(row);
    const last = weeks.reduce<number>((a, x, i) => (x !== null ? i + 1 : a), 0);
    if (last > maxWeeks) maxWeeks = last;
  }
  return { weeks: Math.min(Math.max(headerWeeks, maxWeeks), MAX_WEEKS), rows };
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Default due date (YYYY-MM-DD) of delivery week `wk` of `weeks`: the last one is due on the PO close date and each one before it a
 * week earlier.
 */
export const deliveryDate = (closeDate: string, wk: number, weeks: number): string =>
  new Date(Date.parse(`${closeDate}T00:00:00Z`) - (weeks - wk) * 7 * 86_400_000).toISOString().slice(0, 10);

/** The due date of each delivery week in use: the planner's own date where set, else the default. */
export const dueDatesOf = (grid: PoGrid, closeDate: string) =>
  Array.from({ length: grid.weeks }, (_, i) => grid.dueDates?.[i] || deliveryDate(closeDate, i + 1, grid.weeks));

/**
 * How many weekly deliveries fit between the PO date and its close target date, the last on the close date: one a week, the first at
 * least a week after the PO (24 Dec to 24 Feb is 8). At least 1, at most MAX_WEEKS. Null until both dates are set.
 */
export function weeksToClose(poDate: string, closeDate: string): number | null {
  const from = Date.parse(`${poDate}T00:00:00Z`), to = Date.parse(`${closeDate}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.min(MAX_WEEKS, Math.max(1, Math.floor((to - from) / (7 * 86_400_000))));
}

/** Delivery weeks (1-based) that have a quantity but are due after the PO closes. They block confirming. */
export function weeksAfterClose(grid: PoGrid, closeDate: string): number[] {
  return dueDatesOf(grid, closeDate).flatMap((d, i) => (d > closeDate && grid.rows.some((r) => r.weeks[i]) ? [i + 1] : []));
}

/** Drops unused weeks at the end (our template has 12 columns), so the last delivery read from a file is the one due on the close date. */
export function trimWeeks(grid: PoGrid): PoGrid {
  const used = Math.max(0, ...grid.rows.map((r) => r.weeks.findLastIndex((x) => x !== null) + 1));
  return { ...grid, weeks: used || Math.min(grid.weeks, 4) };
}

/** First day of the month after the PO closes, as YYYY-MM-DD: when a tentative next-month quantity is due. */
export function nextMonthStart(closeDate: string): string {
  const [y, m] = closeDate.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
}

/** Whole parts per week; the remainder goes to the first weeks so nothing is lost. */
export function spreadEvenly(total: number, weeks: number): number[] {
  const base = Math.floor(total / weeks), extra = total - base * weeks;
  return Array.from({ length: weeks }, (_, i) => base + (i < extra ? 1 : 0));
}

export const weekSum = (r: PoGridRow) => r.weeks.reduce<number>((a, x) => a + (x && Number.isFinite(x) ? x : 0), 0);
export const normCode = (s: string) => s.trim().toUpperCase();

/** `new`: we don't have the part. `nobom`: we have it, without a BOM. Neither can be planned, so both keep the PO a draft. */
export type RowStatus = "ok" | "new" | "nobom" | "error";
export interface RowCheck { status: RowStatus; message: string }

/**
 * Review of the grid. `error` rows need the planner; `new` and `nobom` rows need a BOM from the admin. Both block confirming, and a
 * draft can always be saved. `known` holds our finished-part codes, upper-case, and `noBom` the ones without a BOM.
 */
export function checkGrid(grid: PoGrid, known: Set<string>, noBom: Set<string> = new Set()): { rows: RowCheck[]; blocking: number; needBom: string[] } {
  const firstRow = new Map<string, number>();
  const rows = grid.rows.map((r, i): RowCheck => {
    const code = normCode(r.code);
    const nums = [...r.weeks, r.total, r.tentative];
    if (!code) return { status: "error", message: "Part code is missing" };
    if (firstRow.has(code)) return { status: "error", message: `${r.code.trim()} is already on row ${firstRow.get(code)! + 1}` };
    firstRow.set(code, i);
    if (nums.some((x) => x !== null && !Number.isFinite(x))) return { status: "error", message: "Quantities must be whole numbers" };
    const sum = weekSum(r);
    if (r.total !== null && sum === 0 && r.total > 0) return { status: "error", message: `Spread the total of ${r.total} over the weeks` };
    if (r.total !== null && sum !== r.total) {
      const gap = r.total - sum;
      return { status: "error", message: `Weeks add up to ${sum}, total says ${r.total} (${Math.abs(gap)} ${gap > 0 ? "short" : "over"})` };
    }
    if (sum === 0 && !r.tentative) return { status: "error", message: "No quantity in any week" };
    if (!known.has(code)) return r.description.trim() ? { status: "new", message: "New product: it needs a BOM first" } : { status: "error", message: "New product: give its part name" };
    if (noBom.has(code)) return { status: "nobom", message: "No BOM yet, so it can't be planned" };
    return { status: "ok", message: "" };
  });
  const blocking = rows.filter((r) => r.status !== "ok").length + (grid.rows.length === 0 ? 1 : 0);
  const needBom = grid.rows.filter((_, i) => rows[i].status === "new" || rows[i].status === "nobom").map((r) => normCode(r.code));
  return { rows, blocking, needBom };
}

export interface DemandOut { code: string; type: "FIRM" | "FORECAST"; dueDate: string; qty: number }

/** What a confirmed PO becomes: a firm line per delivery week with a quantity, and a forecast line for next month's tentative quantity. */
export function demandFromGrid(grid: PoGrid, closeDate: string): DemandOut[] {
  const out: DemandOut[] = [];
  const due = dueDatesOf(grid, closeDate);
  for (const r of grid.rows) {
    const code = normCode(r.code);
    r.weeks.slice(0, grid.weeks).forEach((q, i) => { if (q && q > 0) out.push({ code, type: "FIRM", dueDate: due[i], qty: q }); });
    if (r.tentative && r.tentative > 0) out.push({ code, type: "FORECAST", dueDate: nextMonthStart(closeDate), qty: r.tentative });
  }
  return out;
}

// Sorting lists by a column. Pure, shared by the tables in the browser and the lists sorted on the server (through the address).

export type SortValue = string | number | null;
export type SortDir = "asc" | "desc";
export interface SortState { key: string; dir: SortDir }
/** What each column sorts by, and which way round it starts: names A to Z, figures biggest first. */
export type SortBy<T> = Record<string, { of: (row: T) => SortValue; first: SortDir }>;

/** Sorted copy. Rows with nothing in that column always come last; equal rows keep their order. Codes sort by their numbers (PO-9 before PO-10). */
export function sortRows<T>(rows: readonly T[], of: (row: T) => SortValue, dir: SortDir): T[] {
  return rows.map((row) => ({ row, v: of(row) })).sort(({ v: x }, { v: y }) => {
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true });
    return dir === "asc" ? c : -c;
  }).map((r) => r.row);
}

const flip = (d: SortDir): SortDir => (d === "asc" ? "desc" : "asc");
/** A click on a column: the same one turns round, another starts its own way. */
export const nextSort = <T,>(now: SortState | null, key: string, by: SortBy<T>): SortState => ({ key, dir: now?.key === key ? flip(now.dir) : by[key].first });

/** In the address a sort is "qty", or "-qty" for biggest first. Unknown columns are ignored. */
export function parseSort<T>(raw: string | undefined, by: SortBy<T>): SortState | null {
  const key = raw?.replace(/^-/, "") ?? "";
  return Object.hasOwn(by, key) ? { key, dir: raw!.startsWith("-") ? "desc" : "asc" } : null;
}
export const sortParam = (s: SortState | null) => (s ? `${s.dir === "desc" ? "-" : ""}${s.key}` : undefined);

const NUMBER = /^([+\-−]?)\s*₹?\s*(\d[\d,]*(?:\.\d+)?)(?![\d\-])(?=$|[\s%/,])/;
const ISO = /^\d{4}-\d{2}-\d{2}/;
const WORDY = /^\d{1,2} [A-Z][a-z]{2} \d{4}\b/;

/** What a column of plain cell text sorts by: dates as dates and quantities as numbers when every filled cell is one, otherwise as text. */
export function textValues(cells: readonly string[]): SortValue[] {
  const texts = cells.map((c) => c.trim()), filled = texts.filter((t) => t && t !== "—");
  const read = (f: (t: string) => SortValue) => texts.map((t) => (t && t !== "—" ? f(t) : null));
  if (filled.every((t) => ISO.test(t))) return read((t) => t);
  if (filled.every((t) => WORDY.test(t))) return read((t) => Date.parse(`${t.match(WORDY)![0]} UTC`));
  if (filled.every((t) => NUMBER.test(t))) return read((t) => { const m = t.match(NUMBER)!; return Number(m[2].replace(/,/g, "")) * (m[1] && m[1] !== "+" ? -1 : 1); });
  return read((t) => t);
}

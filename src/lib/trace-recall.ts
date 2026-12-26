// The recall check on screen: which products a material went into, and where each lot of them is. Pure: the loader is
// server/services/trace-recall.ts, the screen components/trace-recall.tsx.
import type { Tone } from "@/components/ui/tones";

/** A material lot the recall starts from. */
export interface RecallSource { lot: string; item: string; heat: string; grn: string | null; left: string; bins: string; chip: string; tone: Tone }
/** A product lot made from it. `src` says which of the sources (by position) it came from, `regrind` which of them only through regrind. */
export interface RecallLot {
  part: string; lot: string; run: string; qty: number; here: number; shipped: number; chip: string; tone: Tone; where: string;
  /** Packed for or sent to, and the ones it was really sent to. */
  customers: string[]; sentTo: string[]; src: number[]; regrind: number[]; canHold: boolean;
}
export interface RecallProduct { code: string; name: string }
export type Show = "all" | "open" | "shipped";
export interface RecallFilter { src: number | null; show: Show; q: string }

export const PER_PAGE = 5;
const total = (xs: RecallLot[], f: (l: RecallLot) => number) => xs.reduce((a, l) => a + f(l), 0);
const shows = (l: RecallLot, s: Show) => s === "all" || (s === "open" ? l.here > 0 : l.shipped > 0);
const uniq = <T,>(xs: T[]) => [...new Set(xs)];

/** The figures at the top: for the chosen source, whatever else is filtered. */
export function recallFigures(lots: RecallLot[], src: number | null) {
  const mine = lots.filter((l) => src === null || l.src.includes(src));
  return {
    products: uniq(mine.map((l) => l.part)).length, lots: mine.length, runs: uniq(mine.map((l) => l.run)).length,
    shipped: total(mine, (l) => l.shipped), customers: uniq(mine.flatMap((l) => l.sentTo)).length,
    here: total(mine, (l) => l.here), holdable: mine.filter((l) => l.canHold).length,
  };
}

/** What the list shows: the lots of each product that pass the filters, and how many each "All / Not shipped / Shipped" choice would show. */
export function recallGroups(products: RecallProduct[], lots: RecallLot[], f: RecallFilter) {
  const name = new Map(products.map((p) => [p.code, p.name])), words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = lots.filter((l) => {
    if (f.src !== null && !l.src.includes(f.src)) return false;
    const text = [l.part, name.get(l.part), l.lot, l.run, l.where, ...l.customers].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const byPart = Map.groupBy(found.filter((l) => shows(l, f.show)), (l) => l.part);
  return {
    count: { all: found.length, open: found.filter((l) => shows(l, "open")).length, shipped: found.filter((l) => shows(l, "shipped")).length } satisfies Record<Show, number>,
    groups: products.flatMap((p) => {
      const mine = byPart.get(p.code);
      return mine ? [{ ...p, lots: mine, customers: uniq(mine.flatMap((l) => l.customers)), shipped: total(mine, (l) => l.shipped), here: total(mine, (l) => l.here) }] : [];
    }),
  };
}

/** The rows of one page; a page past the end (the list got shorter) gives the last one. */
export function pageOf<T>(rows: T[], page: number, size = PER_PAGE) {
  const last = Math.max(Math.ceil(rows.length / size) - 1, 0), at = Math.min(Math.max(page, 0), last);
  return { rows: rows.slice(at * size, at * size + size), at, last, from: rows.length ? at * size + 1 : 0, to: Math.min(rows.length, at * size + size) };
}

// A price over time, as steps: each price holds until the next one starts. Pure, shared by the services and the graph.

export interface PricePoint {
  date: string; // YYYY-MM-DD, the day the price starts
  price: number;
  source: "approved" | "po" | "file"; // an approved change; what a past PO was raised at; the price on file with no history yet
  label?: string; // "PO-2612-0004", "Standard price"
}

/** In date order, one point per day (the last one given for a day wins), without points that repeat the price before them. */
export function steps(points: PricePoint[]): PricePoint[] {
  const byDay = new Map<string, PricePoint>();
  for (const p of points) byDay.set(p.date, p);
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).filter((p, i, all) => i === 0 || p.price !== all[i - 1].price);
}

/** The price in force on a day, or null before the first one. Points must be in date order. */
export function priceAt(points: PricePoint[], day: string): number | null {
  let at: number | null = null;
  for (const p of points) { if (p.date > day) break; at = p.price; }
  return at;
}

/** Change in percent to one decimal, or null when there is no old price to compare with. */
export const changePct = (from: number | null, to: number) => (from ? Math.round(((to - from) / from) * 1000) / 10 : null);
export const pctText = (p: number | null) => (p === null ? "" : `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)}%`);
/** An average, without a long tail of decimals: paise, or four decimals for things that cost less than a rupee. */
export const avgRupees = (n: number) => { const d = n < 1 ? 1e4 : 100; return rupees(Math.round(n * d) / d); };
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 4 })}`;

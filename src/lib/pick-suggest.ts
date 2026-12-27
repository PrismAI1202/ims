// What a new pick list for a customer starts with: the orders due, and how much of each the boxes that are ready can fill.
// A box is never split, so the quantity offered is always one that whole boxes make up.

export interface ReadyBox { customerId: string; itemId: string; qty: number }
export interface DueLine { customerId: string; itemId: string; open: number; due: string; soon: boolean } // the earliest due first; soon: due by the horizon, or late
/** `load`: what to put on the list now, 0 when nothing is boxed and released yet. `due`: null for boxes nobody has ordered. */
export interface PickSuggestion { customerId: string; itemId: string; qty: number; load: number; due: string | null }

/** The most that whole boxes make without going over `want`. When even one box is more than that, one box. */
export function boxesFor(want: number, boxes: number[]): number {
  let sum = 0;
  for (const q of [...boxes].sort((a, b) => b - a)) if (sum + q <= want) sum += q;
  return sum || (boxes.length ? Math.min(...boxes) : 0);
}

/** One row per customer and part: those that can be loaded now first, then the ones due and not boxed yet. */
export function pickSuggestions(due: DueLine[], ready: ReadyBox[]): PickSuggestion[] {
  const key = (x: { customerId: string; itemId: string }) => `${x.customerId}|${x.itemId}`;
  const boxes = Map.groupBy(ready, key), out = new Map<string, PickSuggestion>();
  for (const d of due) {
    if (d.open <= 0) continue;
    const was = out.get(key(d));
    // Due later: only the next delivery, and only when its boxes are ready to go early.
    if (!d.soon && (was || !boxes.has(key(d)))) continue;
    if (was) was.qty += d.open; else out.set(key(d), { customerId: d.customerId, itemId: d.itemId, qty: d.open, load: 0, due: d.due });
  }
  for (const [k, bs] of boxes) {
    const was = out.get(k), all = bs.reduce((a, b) => a + b.qty, 0);
    if (was) was.load = boxesFor(was.qty, bs.map((b) => b.qty));
    else out.set(k, { customerId: bs[0].customerId, itemId: bs[0].itemId, qty: all, load: all, due: null });
  }
  return [...out.values()].sort((a, b) => Number(b.load > 0) - Number(a.load > 0) || (a.due ?? "9999").localeCompare(b.due ?? "9999"));
}

/** The lines the form opens with: what is ordered and ready. Boxes nobody has ordered are only offered. */
export const startLines = (all: PickSuggestion[], customerId: string): PickSuggestion[] => all.filter((s) => s.customerId === customerId && s.load > 0 && s.due);

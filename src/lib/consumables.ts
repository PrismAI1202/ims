// When to restock a consumable, and how much: from what is really used a day (the store's day-end counts and issues). Pure; the loader is
// server/services/consumables.ts. Kept apart from the material plan, which works from customer orders that consumables don't follow.

export const USAGE_DAYS = 30;     // the window the daily use is averaged over
const SPARE_DAYS = 3;             // kept in hand on top of the delivery time
const COVER_DAYS = 30;            // an order lasts about a month
export const USUAL_LEAD_DAYS = 7; // when no supplier is on file

export interface RestockIn {
  have: number;     // in stock, with QC included
  coming: number;   // ordered or waiting for approval
  used: number; days: number; // used in the window, and how many days it covers
  reorderPoint: number; maxStock: number; leadTimeDays: number | null; packSize: number | null; uom: string;
}
export interface Restock { perDay: number; lasts: number | null; order: number }

/** Order when stock and what is coming won't outlast a delivery, or are down to the reorder point. */
export function restock(i: RestockIn): Restock {
  const perDay = Math.max(i.used, 0) / Math.max(i.days, 1), lead = i.leadTimeDays ?? USUAL_LEAD_DAYS;
  const avail = i.have + i.coming, level = Math.max(i.reorderPoint, perDay * (lead + SPARE_DAYS));
  const lasts = perDay > 0 ? Math.floor(i.have / perDay + 1e-9) : null;
  if (level <= 0 || avail > level) return { perDay, lasts, order: 0 };
  const target = Math.max(i.maxStock, perDay * (lead + COVER_DAYS), level * 2), want = target - avail;
  const step = i.packSize && i.packSize > 0 ? i.packSize : i.uom.toUpperCase() === "KG" ? 0.1 : 1;
  return { perDay, lasts, order: Math.round(Math.ceil(want / step - 1e-9) * step * 1000) / 1000 };
}

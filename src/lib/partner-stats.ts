// How a partner really performs, from orders and deliveries. Pure: the loader (server/services/partners.ts) gathers the rows.
// Days are calendar days in UTC, like the rest of the app's date arithmetic.

const DAY = 86_400_000;
const dayNo = (d: Date) => Math.floor(d.getTime() / DAY);
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** One order line: when it was asked for, when it was wanted, and when the last of it arrived (null while any is still to come). */
export interface LineTiming { orderedAt: Date; due: Date | null; completedAt: Date | null }

export interface Usual { days: number | null; deliveries: number }

/** The middle value, so one very late delivery doesn't move it. Half days round up. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export const daysTaken = (l: LineTiming) => (l.completedAt ? Math.max(0, dayNo(l.completedAt) - dayNo(l.orderedAt)) : null);

export function usualDays(lines: LineTiming[]): Usual {
  const days = lines.flatMap((l) => daysTaken(l) ?? []);
  return { days: median(days), deliveries: days.length };
}

/** Fewer deliveries than this is too few to call "usual"; the screen says how many there were instead. */
export const ENOUGH_DELIVERIES = 3;

export interface OnTime { pct: number | null; onTime: number; due: number }

/**
 * Of the lines due in the period, how many were complete by their due date. A line still open past its date counts as late, so a
 * partner cannot look good by never delivering. One due today that is not complete yet is not judged.
 */
export function onTimeRate(lines: LineTiming[], from: Date, now: Date): OnTime {
  const a = dayNo(from), today = dayNo(now);
  const due = lines.filter((l) => {
    if (!l.due) return false;
    const d = dayNo(l.due);
    return d >= a && (d < today || (d === today && l.completedAt !== null));
  });
  const onTime = due.filter((l) => l.completedAt && dayNo(l.completedAt) <= dayNo(l.due!)).length;
  return { pct: due.length ? Math.round((onTime / due.length) * 100) : null, onTime, due: due.length };
}

export interface ShipLine { id: string; due: Date; createdAt: Date; qty: number; shipped: number }
/**
 * When each customer order line was completed. Orders store how much has shipped but not when, so the shipments of that part are
 * credited again the way they were the first time: oldest due date first, up to what each line records as shipped.
 * A complete line the shipments can't account for is left out of the result.
 */
export function completionDates(lines: ShipLine[], shipments: { at: Date; qty: number }[]): Map<string, Date> {
  const open = [...lines].sort((a, b) => a.due.getTime() - b.due.getTime() || a.createdAt.getTime() - b.createdAt.getTime()).map((l) => ({ l, left: l.shipped }));
  const done = new Map<string, Date>();
  let i = 0;
  for (const s of [...shipments].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    let qty = s.qty;
    while (qty > 0 && i < open.length) {
      const o = open[i], take = Math.min(o.left, qty);
      o.left -= take; qty -= take;
      if (o.left > 0) break;
      if (take > 0 && o.l.shipped >= o.l.qty) done.set(o.l.id, s.at);
      i++;
    }
  }
  return done;
}

/** The period filter: 1 to 730 days, 30 when missing or nonsense. */
export const PERIODS = [7, 30, 90] as const;
export function periodDays(raw: string | undefined): number {
  const n = Math.floor(Number(raw));
  return raw && Number.isFinite(n) && n >= 1 ? Math.min(n, 730) : 30;
}

// Where a customer order stands, from its quantity, what has shipped and its due date. One rule for the timeline, the list and the tests.

export type Standing = "open" | "part" | "overdue" | "shipped" | "forecast";

export interface StandingInput { type: "FIRM" | "SPOT" | "FORECAST"; qty: number; shipped: number; due: string }

export const standingOf = (l: StandingInput, today: string): Standing =>
  l.type === "FORECAST" ? "forecast" : l.shipped >= l.qty ? "shipped" : l.due < today ? "overdue" : l.shipped > 0 ? "part" : "open";

export const STANDING: Record<Standing, { label: string; bg: string; fg: string; ring: string }> = {
  open: { label: "Open", bg: "#1D4ED8", fg: "#fff", ring: "#1D4ED8" },
  part: { label: "Part shipped", bg: "#1D4ED8", fg: "#fff", ring: "#1D4ED8" },
  overdue: { label: "Overdue", bg: "#B42318", fg: "#fff", ring: "#B42318" },
  shipped: { label: "Shipped", bg: "#1E7A46", fg: "#fff", ring: "#1E7A46" },
  forecast: { label: "Forecast", bg: "#fff", fg: "#585C63", ring: "#8A8F98" },
};

/** What is due on one day, for one part, one PO or a whole customer. `left` is still to ship, `sent` has shipped, `forecast` is not an order yet. */
export interface DueChip { due: string; left: number; sent: number; forecast: number; lines: number; standing: Standing }

/** Adds lines up by due date, in date order. The colour follows the orders; a day with only a forecast shows as forecast. */
export function dueChips(lines: StandingInput[], today: string): DueChip[] {
  const byDay = new Map<string, DueChip>();
  for (const l of lines) {
    const c = byDay.get(l.due) ?? { due: l.due, left: 0, sent: 0, forecast: 0, lines: 0, standing: "forecast" as Standing };
    if (l.type === "FORECAST") c.forecast += l.qty; else { c.left += Math.max(l.qty - l.shipped, 0); c.sent += l.shipped; }
    c.lines++;
    byDay.set(l.due, c);
  }
  for (const c of byDay.values()) if (c.left + c.sent > 0) c.standing = standingOf({ type: "FIRM", qty: c.left + c.sent, shipped: c.sent, due: c.due }, today);
  return [...byDay.values()].sort((a, b) => a.due.localeCompare(b.due));
}

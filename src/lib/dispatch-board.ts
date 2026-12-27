// Finished goods › Dispatch: every open customer delivery, customer by customer and PO by PO, with what of it can go on a truck now and
// why the rest can't yet. Pure: the figures per delivery come from lib/fg-orders.ts (fillOrders), loaded by services/fg-view.ts.

export interface BoardLineIn {
  id: string; poKey: string; po: string; customerId: string; customer: string; fgItemId: string; code: string; name: string; due: string;
  open: number; ready: number; waiting: number; held: number; stock: number; loose: number; checking: number; toCome: number;
}

/** Where a delivery stands, from the dispatch officer's side. */
export type LineState = "ready" | "part" | "pdi" | "pack" | "make" | "hold";
export const LINE_STATE: Record<LineState, { label: string; tone: "ok" | "info" | "warn" | "danger" | "neutral" }> = {
  ready: { label: "Ready to load", tone: "ok" },
  part: { label: "Part ready", tone: "info" },
  pdi: { label: "Waiting for PDI", tone: "warn" },
  pack: { label: "To pack", tone: "warn" },
  make: { label: "Still to make", tone: "neutral" },
  hold: { label: "On hold", tone: "danger" },
};

export function lineState(l: Pick<BoardLineIn, "open" | "ready" | "waiting" | "held" | "stock" | "loose" | "checking" | "toCome">): LineState {
  if (l.ready >= l.open) return "ready";
  if (l.ready > 0) return "part";
  if (l.waiting + l.checking > 0) return "pdi";
  if (l.stock + l.loose > 0) return "pack";
  if (l.held > 0 && l.toCome === 0) return "hold";
  return "make";
}

export interface BoardLine extends BoardLineIn { state: LineState; late: boolean }
export interface BoardPo { poKey: string; po: string; due: string; lines: BoardLine[]; ready: number; open: number }
export interface BoardCustomer {
  customerId: string; customer: string; pos: BoardPo[];
  /** Parts that can be loaded now, and on how many deliveries. */ readyParts: number; readyLines: number;
  pendingLines: number; late: number; firstDue: string;
}

export type BoardFilter = "all" | "ready" | "pending";

/**
 * Customers with something to load first (then the earliest due), their POs by due date, the parts of each PO by due date. `filter` keeps
 * only deliveries with something ready to load, or only those not ready yet.
 */
export function dispatchBoard(lines: BoardLineIn[], today: string, filter: BoardFilter = "all"): BoardCustomer[] {
  const keep = (l: BoardLine) => filter === "all" || (filter === "ready" ? l.ready > 0 : l.state !== "ready");
  const customers = new Map<string, BoardCustomer>();
  for (const raw of [...lines].sort((a, b) => a.due.localeCompare(b.due) || a.code.localeCompare(b.code))) {
    const l: BoardLine = { ...raw, state: lineState(raw), late: raw.due < today };
    if (!keep(l)) continue;
    const c = customers.get(l.customerId) ?? customers.set(l.customerId, { customerId: l.customerId, customer: l.customer, pos: [], readyParts: 0, readyLines: 0, pendingLines: 0, late: 0, firstDue: l.due }).get(l.customerId)!;
    let po = c.pos.find((p) => p.poKey === l.poKey);
    if (!po) { po = { poKey: l.poKey, po: l.po, due: l.due, lines: [], ready: 0, open: 0 }; c.pos.push(po); }
    po.lines.push(l);
    const now = Math.min(l.ready, l.open);
    po.ready += now; po.open += l.open;
    c.readyParts += now;
    if (now > 0) c.readyLines++;
    if (l.state !== "ready") c.pendingLines++;
    if (l.late) c.late++;
    if (l.due < c.firstDue) c.firstDue = l.due;
  }
  return [...customers.values()].sort((a, b) => Number(b.readyParts > 0) - Number(a.readyParts > 0) || a.firstDue.localeCompare(b.firstDue) || a.customer.localeCompare(b.customer));
}

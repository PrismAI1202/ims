// Finished goods against customer orders. Pure: the loader (server/services/fg-view.ts) gathers open deliveries, boxes and loose parts;
// this says, order by order, what is packed, what can be packed now and what is still to come.
//
// A box counts for the PO it was packed for. Boxes for stock and loose parts belong to nobody yet, so they go to the deliveries due first.

export interface OrderIn { id: string; poKey: string; fgItemId: string; due: string; open: number }
/** pdi: ok = can be sent, wait = waiting for final inspection, hold = stopped by QA. */
export interface BoxSum { fgItemId: string; poKey: string | null; pdi: "ok" | "wait" | "hold"; qty: number }
export type OrderState = "pack" | "come" | "qa" | "ready";
export interface OrderFill {
  ready: number; waiting: number; held: number; // in boxes for this PO; held ones don't count towards the order
  stock: number; loose: number;                 // could still be used for it: boxes for stock, loose parts QA has passed
  checking: number;                             // loose parts QA hasn't passed yet
  toCome: number;
  state: OrderState;
}

export interface QaParts { lot: string; free: number }
/**
 * `loose` per part is the loose parts of each lot QA has passed; `withQa` the lots it still has to check, whose parts can't be packed yet.
 * `checkFor` says which orders each of those lots is for. A box never mixes lots, so an order can be packed now when one
 * lot fills a box of the usual size, or when what is loose finishes the order. Odd leftovers alone aren't called packable.
 */
export function fillOrders<O extends OrderIn>(orders: O[], boxes: BoxSum[], loose: Map<string, number[]>, boxSize: Map<string, number>, withQa: Map<string, QaParts[]> = new Map()): { rows: (O & OrderFill)[]; looseLeft: Map<string, number>; checkFor: Map<string, O[]> } {
  const unchecked = new Map([...withQa].map(([k, lots]) => [k, lots.map((l) => ({ ...l }))])), checkFor = new Map<string, O[]>();
  const pool = new Map<string, Record<BoxSum["pdi"], number>>(), key = (item: string, po: string | null) => `${item} ${po ?? ""}`;
  for (const b of boxes) {
    const k = key(b.fgItemId, b.poKey), p = pool.get(k) ?? { ok: 0, wait: 0, hold: 0 };
    p[b.pdi] += b.qty; pool.set(k, p);
  }
  const free = new Map([...loose].map(([k, lots]) => [k, lots.reduce((a, n) => a + n, 0)]));
  const fullBoxes = new Map([...loose].map(([k, lots]) => { const size = boxSize.get(k) ?? 1; return [k, lots.reduce((a, n) => a + Math.floor(n / size) * size, 0)]; }));
  const take = (p: Record<BoxSum["pdi"], number> | undefined, what: BoxSum["pdi"], want: number) => { const n = Math.min(p?.[what] ?? 0, Math.max(0, want)); if (p) p[what] -= n; return n; };
  const rows = [...orders].sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id)).map((o) => {
    const mine = pool.get(key(o.fgItemId, o.poKey)), any = pool.get(key(o.fgItemId, null));
    const ready = take(mine, "ok", o.open), waiting = take(mine, "wait", o.open - ready);
    let left = o.open - ready - waiting;
    const held = take(mine, "hold", left);
    const passed = take(any, "ok", left), stock = passed + take(any, "wait", left - passed);
    left -= stock;
    return { o, ready, waiting, held, stock, left };
  });
  return {
    rows: rows.map(({ o, ready, waiting, held, stock, left }) => {
      const loosePart = Math.min(left, free.get(o.fgItemId) ?? 0);
      free.set(o.fgItemId, (free.get(o.fgItemId) ?? 0) - loosePart);
      let toCome = left - loosePart;
      for (const l of unchecked.get(o.fgItemId) ?? []) {
        const n = Math.min(toCome, l.free);
        if (n <= 0) continue;
        l.free -= n; toCome -= n;
        checkFor.set(l.lot, [...(checkFor.get(l.lot) ?? []), o]);
      }
      const checking = left - loosePart - toCome, size = boxSize.get(o.fgItemId) ?? 1;
      const full = loosePart >= size && (fullBoxes.get(o.fgItemId) ?? 0) >= size;
      if (full) fullBoxes.set(o.fgItemId, fullBoxes.get(o.fgItemId)! - Math.floor(loosePart / size) * size);
      const canPack = stock > 0 || full || (loosePart > 0 && toCome === 0 && checking === 0);
      const state: OrderState = canPack ? "pack" : toCome > 0 ? "come" : waiting + checking > 0 ? "qa" : "ready";
      return { ...o, ready, waiting, held, stock, loose: loosePart, checking, toCome, state };
    }),
    looseLeft: free, checkFor,
  };
}

export interface LooseLot { lot: string; bin: string; free: number }
/**
 * Boxes to make from each lot, oldest first, until `need` is covered. Part-filled boxes are suggested only to finish the order: one from a
 * single lot when a lot has enough, else one from each lot in turn, as a box never mixes lots.
 */
export function suggestBoxes(lots: LooseLot[], size: number, need: number): { boxes: number; partBox: number }[] {
  const out = lots.map(() => ({ boxes: 0, partBox: 0 }));
  if (!(size > 0)) return out;
  let left = Math.max(0, need), count = 0;
  lots.forEach((l, i) => {
    const boxes = Math.min(Math.floor(l.free / size), Math.floor(left / size), 200 - count);
    out[i].boxes = boxes; left -= boxes * size; count += boxes;
  });
  const spare = lots.map((l, i) => l.free - out[i].boxes * size);
  if (left <= 0 || spare.reduce((a, n) => a + n, 0) < left) return out;
  const one = left < size ? spare.findIndex((n) => n >= left) : -1;
  spare.forEach((n, i) => {
    if (left <= 0 || count >= 200 || (one >= 0 && i !== one)) return;
    const partBox = Math.min(n, left, size - 1);
    if (partBox > 0) { out[i].partBox = partBox; left -= partBox; count++; }
  });
  return out;
}

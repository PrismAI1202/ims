// The Issue desk issues by lot; the ledger moves bags. Count & label splits a lot into bags (child lots `<lot>-P01`, one label each),
// so a lot-level quantity is spread over its bags here: the bags the store scanned (or typed) first, then the rest in bag order.
// A lot that was never split has no bag lots: a tag typed for it is only written on the slip.

export interface Bag { lotNumber: string; bin: string; qty: number; packNo: number | null }
export interface BagPick { lotNumber: string; bin: string; qty: number; bagTag?: string }

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** Reads the scanned or typed bag tags of one lot: one per line or comma, blanks and repeats dropped. */
export function readBagTags(raw: string): string[] {
  const out: string[] = [];
  for (const t of raw.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean)) if (!out.some((o) => same(o, t))) out.push(t);
  return out;
}

/**
 * Spreads `qty` of a lot over its bags. Throws a plain Error (the caller turns it into a DomainError) when a scanned tag isn't a bag of
 * this lot in store, or when the lot holds less than asked.
 */
export function spreadOverBags(lot: string, bags: Bag[], qty: number, tags: string[], uom = ""): BagPick[] {
  const split = bags.some((b) => b.packNo !== null);
  const unit = uom ? ` ${uom}` : "";
  const total = bags.reduce((a, b) => a + b.qty, 0);
  if (qty > total + 1e-9) throw new Error(`Lot ${lot} has only ${Math.round(total * 1000) / 1000}${unit} in store.`);
  const scanned: Bag[] = [];
  for (const t of split ? tags : []) {
    const mine = bags.filter((b) => same(b.lotNumber, t));
    if (mine.length === 0) throw new Error(`Bag ${t} isn't a bag of lot ${lot} in store. Scan a bag of this lot, or clear the tag.`);
    scanned.push(...mine);
  }
  const order = [...scanned, ...bags.filter((b) => !scanned.includes(b))];
  const picks: BagPick[] = [];
  let left = qty;
  for (const b of order) {
    if (left <= 1e-9) break;
    const take = Math.min(b.qty, left);
    left -= take;
    picks.push({ lotNumber: b.lotNumber, bin: b.bin, qty: Math.round(take * 1000) / 1000, ...(scanned.includes(b) ? { bagTag: b.lotNumber } : {}) });
  }
  // A lot without bag lots: whatever was typed (the supplier's bag numbers) goes on its issue lines as written.
  if (!split && tags.length) for (const p of picks) p.bagTag = tags.join(", ");
  return picks;
}

/**
 * How many bags a quantity is: the bags of the lot in that bin, taken in order (a lot never split counts in the item's pack size).
 * `opened` is true when the last bag is only partly given. Null when nothing says how big a bag is.
 */
export function bagsFor(bags: { qty: number }[], qty: number, packSize: number | null): { count: number; opened: boolean } | null {
  if (!(qty > 0)) return { count: 0, opened: false };
  if (bags.length) {
    let left = qty, count = 0, opened = false;
    for (const b of bags) { if (left <= 1e-9) break; count++; if (left < b.qty - 1e-9) opened = true; left -= b.qty; }
    return { count, opened };
  }
  if (!packSize || packSize <= 0) return null;
  const count = Math.ceil(qty / packSize - 1e-9);
  return { count, opened: Math.abs(count * packSize - qty) > 1e-9 };
}

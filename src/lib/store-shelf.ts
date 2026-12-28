import type { StoreDef, StoreKind } from "@/lib/stores";
import type { WhyUse } from "@/lib/mrp-why";

// What a store holds, item by item, and whether each needs attention. Pure: shared by the Stores page, its left panel and the item panel.

/** How far ahead "Orders need" looks. */
export const SHELF_DAYS = 30;

export interface Delivery { poNumber: string; supplier: string; qty: number; due: string | null }
export interface ShelfItem {
  itemId: string; code: string; name: string; category: string; uom: string;
  have: number;             // usable stock in this store
  staged: number;           // the part of it still in staging, without a bin
  atQc: number;             // with QA, not in `have`
  pdi: number;              // finished parts waiting for the pre-dispatch inspection
  min: number; rop: number; max: number; level: "RED" | "YELLOW" | "GREEN";
  need: number;             // what orders take in the next SHELF_DAYS days
  today: number;            // what today's machine plan takes
  order: number; deliveries: Delivery[]; // approved supplier orders still to arrive, first due first
  other: number;            // finished parts only: how many the other store (FG or WIP) holds
  why: WhyUse[];
  bins: string[]; lots: string[];
}

export type Tone = "bad" | "warn" | "info" | "good" | "mute";
export interface ShelfState { key: string; label: string; tone: Tone; rank: number }

const EPS = 1e-6;
export const amount = (x: number) => (Math.round(x * 10) / 10).toLocaleString("en-IN");
const is = (key: string, tone: Tone, rank: number, short?: number): ShelfState => ({ key, label: short === undefined ? key : `${key} ${amount(short)}`, tone, rank });

export const isPartsStore = (kind: StoreKind) => kind === "WIP" || kind === "FG";
/** Stores whose items are bought: they have levels, deliveries and a Raise PO button. */
export const isBoughtStore = (kind: StoreKind) => !isPartsStore(kind) && kind !== "REGRIND";

/** How an item stands. Parts are judged against orders (FG first, then WIP); everything else also against its minimum, reorder level and maximum. */
export function shelfState(kind: StoreKind, i: Pick<ShelfItem, "have" | "need" | "order" | "min" | "rop" | "max" | "other">): ShelfState {
  if (isPartsStore(kind)) {
    // FG covers orders first, so WIP only has to bring what FG does not hold.
    const need = kind === "WIP" ? Math.max(i.need - i.other, 0) : i.need;
    if (need <= EPS) return is("In stock", "mute", 5);
    if (i.have + EPS >= need) return is("Covers orders", "good", 4);
    if (kind === "FG" && i.have + i.other + EPS >= need) return is("Rest is in WIP", "warn", 2);
    return is("Short", "bad", 0, need - i.have - (kind === "FG" ? i.other : 0));
  }
  const after = i.have - i.need;
  if (after + i.order < -EPS) return is("Short", "bad", 0, -after - i.order);
  if (!i.max && !i.rop && !i.min) return i.have > EPS ? is(kind === "REGRIND" ? "In stock" : "No levels set", "mute", 6) : is("Empty", "mute", 7);
  if (i.have < i.min) return i.order > 0 ? is(i.have > EPS ? "Low, on the way" : "Out, on the way", "warn", 1) : is("Below minimum", "bad", 0);
  if (after < i.min) return is("Low after orders", "warn", 2);
  if (i.have <= i.rop) return is("Time to reorder", "warn", 2);
  if (i.max > 0 && after > i.max) return is("More than needed", "info", 4);
  return is("Enough", "good", 5);
}

export const needsAttention = (s: ShelfState) => s.tone === "bad" || s.tone === "warn";

/** Filters by stock level, for the links on Home ("at or below reorder level", "low after today"). */
export const LEVEL_FILTERS = [
  { key: "RED", label: "Below minimum now" },
  { key: "YELLOW", label: "At reorder level now" },
  { key: "TODAY", label: "Low after today's plan" },
] as const;

export function matchesStatus(filter: string, i: ShelfItem, s: ShelfState): boolean {
  if (!filter) return true;
  if (filter === "RED" || filter === "YELLOW") return i.level === filter;
  if (filter === "TODAY") return i.have - i.today <= i.rop;
  return s.key === filter;
}

/** Where the bar's colours change and where the marker stands (what is left after orders), in percent of the maximum. Null: no levels. */
export function levelBar(i: Pick<ShelfItem, "have" | "need" | "min" | "rop" | "max">) {
  if (!(i.max > 0)) return null;
  const pct = (v: number) => Math.max(0, Math.min(100, (v / i.max) * 100));
  return { min: pct(i.min), rop: Math.max(pct(i.rop), pct(i.min)), left: pct(i.have - i.need) };
}

/** What waits in one store: lots passed by QA to count and store, items short or low, consumables not counted today, and lots that have to move on from WIP. */
export interface StoreWork { toStore: number; attention: number; toCount: number; toMove: number; total: number }
export function storeWork(store: Pick<StoreDef, "kind" | "sections">, shelf: { items: ShelfItem[]; toStore: number }, { toCount = 0, toMove = 0 }: { toCount?: number; toMove?: number } = {}): StoreWork {
  const toStore = store.sections.includes("staging") ? shelf.toStore : 0, attention = shelf.items.filter((i) => needsAttention(shelfState(store.kind, i))).length;
  return { toStore, attention, toCount, toMove, total: toStore + attention + toCount + toMove };
}

/** The small line under a store's name in the left panel. */
export function storeNote(s: { items: number; toStore: number; attention: number; toCount?: number; toMove?: number }): { text: string; urgent: boolean } {
  const bits = [
    s.toStore > 0 && `${s.toStore} lot${s.toStore === 1 ? "" : "s"} to store`,
    s.attention > 0 && `${s.attention} item${s.attention === 1 ? " needs" : "s need"} attention`,
    !!s.toMove && `${s.toMove} lot${s.toMove === 1 ? "" : "s"} to move on`,
    !!s.toCount && `${s.toCount} to count today`,
  ].filter(Boolean);
  return bits.length ? { text: bits.join(", "), urgent: true } : { text: s.items ? "All fine" : "Nothing kept here yet", urgent: false };
}

import { expectedConsumption } from "@/server/services/bom-math";

// What the plan says production should book once a job's time is over: the parts still to book, the shots they take, and the material
// that goes with them. Only a suggestion: the engineer checks it against what really happened (rejects, a breakdown, a different lot).

export interface SuggestFeed { itemId: string; regrind: boolean; pct: number | null; lots: string[] }
export interface BookingSuggestion {
  good: number; shots: number; rejected: 0;
  lots: Record<string, { lot: string; qty: number }>; // by item id; only for materials with a lot the store gave this machine
}

export function suggestBooking(input: { left: number; cavities: number; partWeightG: number; runnerWeightG: number; feed: SuggestFeed[] }): BookingSuggestion | null {
  const good = Math.round(input.left);
  if (!(good > 0) || !(input.cavities > 0)) return null;
  const shots = Math.ceil(good / input.cavities);
  // The feed is the BOM's default blend (resin + masterbatch = 100%) and the regrind it allows in place of the resin, up to its %.
  // Regrind is only suggested when the store gave this machine some, and then its share comes out of the main resin (listed first).
  const base = input.feed.filter((f) => f.pct !== null && !f.regrind).map((f) => ({ ...f }));
  const rg = input.feed.filter((f) => f.pct !== null && f.regrind && f.lots.length > 0).map((f) => ({ ...f }));
  const main = base[0];
  for (const r of rg) { const take = Math.min(r.pct!, main?.pct ?? 0); r.pct = take; if (main) main.pct = main.pct! - take; }
  const blend = [...base, ...rg];
  const expected = expectedConsumption({
    lines: blend.map((f) => ({ itemId: f.itemId, kind: f.regrind ? "REGRIND" : "RESIN", pct: f.pct ?? 0 })),
    cavities: input.cavities, partWeightG: input.partWeightG, runnerWeightG: input.runnerWeightG, shots, goodParts: good, rejectParts: 0,
  });
  const lots: BookingSuggestion["lots"] = {};
  for (const e of expected) {
    const lot = blend.find((f) => f.itemId === e.itemId)?.lots[0];
    if (lot && e.expectedQty > 0) lots[e.itemId] = { lot, qty: Math.round(e.expectedQty * 100) / 100 };
  }
  return { good, shots, rejected: 0, lots };
}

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
  const blend = input.feed.filter((f) => f.pct !== null);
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

export interface BinChoice { code: string; label: string }

/** Bins to offer for an item: those that already hold it, then empty ones, then the rest. */
export function binChoices(bins: { code: string }[], item: string, held: { bin: string; item: string }[]): BinChoice[] {
  const has = new Set(held.filter((h) => h.item === item).map((h) => h.bin)), used = new Set(held.map((h) => h.bin));
  const rank = (c: string) => (has.has(c) ? 0 : used.has(c) ? 2 : 1);
  return [...bins].sort((a, b) => rank(a.code) - rank(b.code) || a.code.localeCompare(b.code))
    .map((b) => ({ code: b.code, label: `${b.code}${has.has(b.code) ? ` · holds ${item}` : used.has(b.code) ? "" : " · empty"}` }));
}

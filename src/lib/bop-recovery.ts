// Rejected parts with bought-out parts in them (inserts, screws) can be reground once those are taken out. This says how many come out, for
// the QC forms and the services alike.

/** A bought-out part in a rejected part, and how many of it each part holds. */
export interface BopInPart { itemId: string; code: string; name: string; uom: string; perPart: number }

/** How many are in `parts` rejected parts. */
export const bopsInside = (b: Pick<BopInPart, "perPart">, parts: number) => Math.round(b.perPart * parts * 1000) / 1000;

/** The form field that holds how many of an item came out good. */
export const goodField = (itemId: string) => `bopGood_${itemId}`;
/** The form field that holds how many of an item couldn't be taken out. */
export const stuckField = (itemId: string) => `bopStuck_${itemId}`;
/** The form field that holds how many parts still have some in them. */
export const STUCK_PARTS = "stuckParts";

/** What couldn't be taken out: how many of each item, and how many parts hold them. Those parts are scrapped whole: no metal may reach the grinder. */
export interface Stuck { parts: number; items: Record<string, number> }
const total = (items: Record<string, number>) => Object.values(items).reduce((a, x) => a + (x || 0), 0);

/** The fewest parts that can hold what is stuck. */
export const leastStuckParts = (bops: Pick<BopInPart, "itemId" | "perPart">[], items: Record<string, number>) =>
  Math.max(0, ...bops.map((b) => Math.ceil((items[b.itemId] || 0) / b.perPart - 1e-9)));

/** What is wrong with the number of parts that still hold something, or null. */
export function wrongStuckParts(bops: Pick<BopInPart, "itemId" | "perPart">[], parts: number, stuck: Stuck): string | null {
  if (total(stuck.items) <= 0) return stuck.parts > 0 ? "Enter what wasn't extracted from those parts." : null;
  const least = leastStuckParts(bops, stuck.items);
  if (!Number.isInteger(stuck.parts) || stuck.parts < least) return `What wasn't extracted is in at least ${least.toLocaleString("en-IN")} part${least === 1 ? "" : "s"}.`;
  if (stuck.parts > parts) return `Only ${parts.toLocaleString("en-IN")} part${parts === 1 ? " is" : "s are"} being reground.`;
  if (bops.every((b) => Number.isInteger(b.perPart)) && stuck.parts > total(stuck.items)) return `Only ${total(stuck.items).toLocaleString("en-IN")} not extracted, so they can't be in ${stuck.parts.toLocaleString("en-IN")} parts.`;
  return null;
}

/** What is wrong with the numbers typed for an item, or null: the good ones, and those that couldn't come out. */
export function wrongGood(b: Pick<BopInPart, "code" | "perPart">, parts: number, good: number | undefined, stuck = 0): string | null {
  const total = bopsInside(b, parts), whole = Number.isInteger(b.perPart);
  if (good === undefined || !Number.isFinite(good)) return `Enter how many of the ${total.toLocaleString("en-IN")} ${b.code} were extracted (0 if none).`;
  if (good < 0 || (whole && !Number.isInteger(good))) return `Enter the extracted ${b.code} as a whole number.`;
  if (!Number.isFinite(stuck) || stuck < 0 || (whole && !Number.isInteger(stuck))) return `Enter the ${b.code} not extracted as a whole number.`;
  if (good + stuck > total) return `Only ${total.toLocaleString("en-IN")} ${b.code} are in ${parts.toLocaleString("en-IN")} parts.`;
  return null;
}

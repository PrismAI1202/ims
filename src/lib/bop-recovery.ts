// Rejected parts with bought-out parts in them (inserts, screws) can be reground once those are taken out. This says how many come out, for
// the QC forms and the services alike.

/** A bought-out part in a rejected part, and how many of it each part holds. */
export interface BopInPart { itemId: string; code: string; name: string; uom: string; perPart: number }

/** How many are in `parts` rejected parts. */
export const bopsInside = (b: Pick<BopInPart, "perPart">, parts: number) => Math.round(b.perPart * parts * 1000) / 1000;

/** The form field that holds how many of an item came out good. */
export const goodField = (itemId: string) => `bopGood_${itemId}`;
/** The tick that says every one of them is out: no metal may reach the grinder. */
export const ALL_OUT = "bopsOut";

/** What is wrong with the number of good ones typed for an item, or null. */
export function wrongGood(b: Pick<BopInPart, "code" | "perPart">, parts: number, good: number | undefined): string | null {
  const total = bopsInside(b, parts), whole = Number.isInteger(b.perPart);
  if (good === undefined || !Number.isFinite(good)) return `Enter how many of the ${total.toLocaleString("en-IN")} ${b.code} came out good (0 if none).`;
  if (good < 0 || (whole && !Number.isInteger(good))) return `Enter the good ${b.code} as a whole number.`;
  if (good > total) return `Only ${total.toLocaleString("en-IN")} ${b.code} are in ${parts.toLocaleString("en-IN")} parts.`;
  return null;
}

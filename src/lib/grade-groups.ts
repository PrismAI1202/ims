import { matches } from "@/lib/url";

// What the Equivalent groups screen says about a group. Pure: the figures come from server/services/equivalents.ts.

type Grade = { status: "PENDING_QA" | "APPROVED" | "REJECTED"; gradeName: string; itemCode: string | null; supplierName: string };
export interface GroupFacts { name: string; code: string; itemCode: string; onHand: number; min: number; grades: Grade[]; category?: string }

const count = (g: GroupFacts, s: Grade["status"]) => g.grades.filter((x) => x.status === s).length;
const isLow = (g: GroupFacts) => g.onHand < g.min;

/** The one thing to know about a group, the most serious first. */
export function groupState(g: GroupFacts): { tone: "ok" | "warn" | "danger"; text: string } {
  const ok = count(g, "APPROVED"), waiting = count(g, "PENDING_QA");
  if (isLow(g)) return { tone: "danger", text: `Below minimum${ok === 0 ? ", and no approved grade" : ok === 1 ? ", and only one approved source" : ""}` };
  if (ok === 0) return waiting ? { tone: "warn", text: `No approved grade yet. ${waiting} waiting for QA` } : { tone: "danger", text: g.grades.length ? "No approved grade" : "No grades yet" };
  if (ok === 1) return { tone: "warn", text: `Only one approved source${waiting ? `. ${waiting} waiting for QA` : ""}` };
  if (waiting) return { tone: "warn", text: `${waiting} grade${waiting === 1 ? "" : "s"} waiting for QA` };
  return { tone: "ok", text: `${ok} approved sources` };
}

export const GROUP_FILTERS = [
  { key: "all", label: "All", is: () => true },
  { key: "resin", label: "Resin", is: (g: GroupFacts) => g.category === "RM_RESIN" },
  { key: "mb", label: "Masterbatch", is: (g: GroupFacts) => g.category === "RM_MASTERBATCH" },
  { key: "bop", label: "BOP", is: (g: GroupFacts) => g.category === "BOP" },
  { key: "pkg", label: "Packing", is: (g: GroupFacts) => g.category === "PACKAGING" },
  { key: "waiting", label: "Waiting for QA", is: (g: GroupFacts) => count(g, "PENDING_QA") > 0 },
  { key: "needs", label: "Needs a grade", is: (g: GroupFacts) => count(g, "APPROVED") < 2 },
  { key: "low", label: "Below minimum", is: isLow },
] as const;
export type GroupFilter = (typeof GROUP_FILTERS)[number]["key"];
export const filterOf = (raw: string | null | undefined): GroupFilter => GROUP_FILTERS.find((f) => f.key === raw)?.key ?? "all";

export function findGroups<T extends GroupFacts>(groups: T[], q: string, show: GroupFilter): T[] {
  const is = GROUP_FILTERS.find((f) => f.key === show)!.is;
  return groups.filter((g) => is(g) && matches(q, g.code, g.name, g.itemCode, ...g.grades.flatMap((x) => [x.gradeName, x.itemCode, x.supplierName])));
}

/** The stock bar in percent of its width: how far it is filled and where the minimum is. Stock at the minimum always reaches the mark. */
export function stockScale(onHand: number, min: number): { fill: number; mark: number | null; low: boolean } {
  const full = Math.max(onHand, min) * 1.15;
  if (full <= 0) return { fill: 0, mark: null, low: false };
  return { fill: (Math.max(onHand, 0) / full) * 100, mark: min > 0 ? (min / full) * 100 : null, low: onHand < min };
}

/** How much the BOMs that allow a stand-in let it replace: "25%", "10 to 50%", or "all of it"; null when none does. */
export function allowedRange(uses: { allowed: boolean; maxPct: number | null }[]): string | null {
  const at = uses.filter((u) => u.allowed).map((u) => u.maxPct ?? 100);
  if (at.length === 0) return null;
  const low = Math.min(...at), high = Math.max(...at);
  return low === high ? (low === 100 ? "all of it" : `${low}%`) : `${low} to ${high}%`;
}

import { receiveHref } from "@/lib/receive";
import { hubTabs, viewDef } from "@/lib/views";

// The checks a QC report is written at. IQC is done under Receive goods (/receive); the Quality screen has the rest as its tabs, in the order a
// part meets them, then the check of a load. Which of them a role works on comes from the permissions it holds (see the `tabs` of the quality
// view in views.ts), so Settings and the screen itself read from the same list.

export type QualityTab = "inward" | "firstqc" | "finalqc" | "pdi" | "pdir";
/** The four checks that write a QC report. `pdir`, the check of a load before it goes on the truck, keeps its own records (services/pdir.ts). */
export type CheckTab = Exclude<QualityTab, "pdir">;

export const QUALITY_TAB_LABEL: Record<QualityTab, string> = { inward: "IQC", firstqc: "First QC", finalqc: "Final QC", pdi: "PDI", pdir: "Before loading" };

/** The QC stage (as stored on a report) each tab decides. */
export const TAB_STAGE = { inward: "IQC", firstqc: "FIRST_QC", finalqc: "FINAL_QC", pdi: "PDI" } as const satisfies Record<CheckTab, string>;
export type TabStage = (typeof TAB_STAGE)[CheckTab];
export const tabOfStage = (stage: string): CheckTab => (Object.keys(TAB_STAGE) as CheckTab[]).find((t) => TAB_STAGE[t] === stage) ?? "inward";

/** Tabs that were merged into others: old bookmarks and notifications still open the right list. */
const MERGED: Record<string, QualityTab> = { scrap: "firstqc", rtv: "inward" };

/** Every tab of Quality, in the order a part meets them. Whoever has the Quality screen sees them all, so nobody has to guess what else is checked. */
export const QUALITY_TABS = (Object.keys(QUALITY_TAB_LABEL) as QualityTab[]).filter((t) => t !== "inward");

/** The checks on the Quality screen a user decides at. On the others they can look but not change anything. */
export function qualityTabs(permissions: readonly string[]): QualityTab[] {
  return hubTabs(viewDef("quality")!, permissions) as QualityTab[];
}

/** Every check this user decides at, IQC (under Receive goods) too: QA's Home and the QC queue. */
export const checksOf = (permissions: readonly string[]): QualityTab[] => [...(permissions.includes("qc.inspect") ? ["inward" as const] : []), ...qualityTabs(permissions)];

/** The tab an address asks for, if it is one. */
export function readTab(v: string | undefined): QualityTab | undefined {
  if (!v) return undefined;
  return Object.hasOwn(QUALITY_TAB_LABEL, v) ? (v as QualityTab) : Object.hasOwn(MERGED, v) ? MERGED[v] : undefined;
}

/** Where a check lives, for links from Home, the inbox and notifications. */
export const qualityHref = (tab: QualityTab) => (tab === "inward" ? receiveHref("checks") : `/quality?tab=${tab}`);
/** The reports of a check. */
export const logHref = (tab: QualityTab) => (tab === "inward" ? receiveHref("reports") : `${qualityHref(tab)}&show=log`);
/** One lot waiting at a check, opened. */
export const checkHref = (tab: QualityTab, lotNumber: string) => `${qualityHref(tab)}&lot=${encodeURIComponent(lotNumber)}`;
/** Where a check opened from another screen goes back to: only Stores and Traceability are taken. */
export const returnTo = (from: string | null | undefined): string | undefined => (from?.startsWith("/stock?") || from?.startsWith("/trace?") ? from : undefined);
/** One QC report, opened from the tab's log (by report number or id). */
export const reportHref = (stage: string, id: string) => `${logHref(tabOfStage(stage))}&report=${encodeURIComponent(id)}`;

import type { CheckAnswer } from "@/lib/qc-checks";
import { holding, holdingParts, type PresetCheck } from "@/lib/qc-presets";

// Receiving goods: supplier PO, arrival, IQC at the dock, GRN, put away. The rules both the screens and the services need. Pure.

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

// ───────── The parts of the screen ─────────

export type ReceiveTab = "deliveries" | "checks" | "returns" | "grns" | "reports";
export const RECEIVE_TABS: { key: ReceiveTab; title: string; label: string; note: string }[] = [
  { key: "deliveries", title: "Deliveries", label: "Trucks", note: "Arrival, IQC and GRN" },
  { key: "checks", title: "Stock to check", label: "Recheck", note: "In staging, waiting for IQC" },
  { key: "returns", title: "Send back", label: "Return", note: "Rejected, for the supplier" },
  { key: "grns", title: "GRNs", label: "GRNs", note: "What was received" },
  { key: "reports", title: "IQC reports", label: "Reports", note: "The last 90 days" },
];
export const receiveTab = (v: string | null | undefined): ReceiveTab => RECEIVE_TABS.find((t) => t.key === v)?.key ?? "deliveries";
export const receiveHref = (tab: ReceiveTab) => (tab === "deliveries" ? "/receive" : `/receive?tab=${tab}`);

// ───────── What is coming ─────────

export type ArrivalState = "iqc" | "grn" | "overdue" | "today" | "later" | "undated";
/** Where a PO with goods still to come stands against its date. Both are plant days ("2027-01-02"). */
export const dueState = (due: string | null, today: string): ArrivalState => (!due ? "undated" : due < today ? "overdue" : due === today ? "today" : "later");
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export const ARRIVAL_FILTERS = [
  { key: "all", label: "All" }, { key: "dock", label: "At dock" }, { key: "overdue", label: "Overdue" }, { key: "today", label: "Due today" }, { key: "later", label: "Later" },
] as const;
export type ArrivalFilter = (typeof ARRIVAL_FILTERS)[number]["key"];
export const arrivalFilter = (v: string | null | undefined): ArrivalFilter => ARRIVAL_FILTERS.find((f) => f.key === v)?.key ?? "all";
export function inFilter(state: ArrivalState, f: ArrivalFilter): boolean {
  if (f === "all") return true;
  if (f === "dock") return state === "iqc" || state === "grn";
  return f === "later" ? state === "later" || state === "undated" : state === f;
}
/** Most urgent first: what stands at the dock, then late, then today, then by date. */
export const ARRIVAL_RANK: Record<ArrivalState, number> = { grn: 0, iqc: 1, overdue: 2, today: 3, later: 4, undated: 5 };

// ───────── IQC ─────────

export type IqcDecision = "APPROVED" | "DEVIATED" | "REJECTED";

/** What an item without a QC preset is checked for: nothing measured, since nobody said what is right for it. */
export function standardIqc(category: string): PresetCheck[] {
  return [
    { key: "std_right", label: "Right item and grade, as on the PO", type: "ok" },
    { key: "std_pack", label: "Packing is whole, clean and dry", type: "ok", holdsPart: true, photo: true },
    ...(category.startsWith("RM_") ? [{ key: "std_coa", label: "The COA is for this lot and its values are right", type: "ok" as const }] : []),
  ];
}

/** Why a decision doesn't fit what was found, or null. `failed`: of a lot that passes, how much goes back. */
export function iqcProblem(x: { decision: IqcDecision; checks: CheckAnswer[]; qty: number; uom: string; failed: number }): { message: string; fields: string[] } | null {
  const of = `${nf(x.qty)} ${x.uom}`, names = (cs: CheckAnswer[]) => cs.map((c) => c.label).join(", "), no = (message: string) => ({ message, fields: ["failedQty"] });
  const stops = holding(x.checks), part = holdingParts(x.checks);
  if (x.decision === "APPROVED" && stops.length) return { message: `${names(stops)} failed, and that holds the whole lot. Accept it on deviation with the reason, or reject it.`, fields: [] };
  if (!Number.isFinite(x.failed) || x.failed < 0) return no("Enter the quantity that failed.");
  if (x.decision === "REJECTED") return null;
  if (part.length && x.failed === 0) return no(`${names(part)} failed. Enter how much of the ${of} failed.`);
  if (x.failed > 0 && x.failed >= x.qty) return no(x.failed > x.qty ? `Only ${of} came in this lot.` : "All of it failed, so reject the lot instead.");
  if (x.failed > 0 && !Number.isInteger(x.failed) && x.uom.toUpperCase() === "NOS") return no("Enter whole numbers of parts.");
  return null;
}

/** What goes on the GRN and what goes back, from what was counted. */
export function splitOf(x: { counted: number; decision: IqcDecision | null; failed: number }): { accepted: number; rejected: number } {
  if (!x.decision) return { accepted: 0, rejected: 0 };
  return x.decision === "REJECTED" ? { accepted: 0, rejected: x.counted } : { accepted: r3(x.counted - x.failed), rejected: x.failed };
}

/** "200 packs of 25 KG", when the two are known. */
export const packsText = (packs: number | null, qty: number, uom: string) => (packs && packs > 0 ? `${nf(packs)} pack${packs === 1 ? "" : "s"}${Number.isInteger(r3(qty / packs) * 1000) ? ` of ${nf(r3(qty / packs))} ${uom}` : ""}` : null);

/** The result in a word, for a badge. */
export function resultOf(x: { decision: IqcDecision | null; failed: number }): { text: string; tone: "ok" | "warn" | "danger" | "neutral" } {
  if (!x.decision) return { text: "To check", tone: "neutral" };
  if (x.decision === "REJECTED") return { text: "Rejected", tone: "danger" };
  if (x.failed > 0) return { text: "Part rejected", tone: "warn" };
  return x.decision === "DEVIATED" ? { text: "On deviation", tone: "warn" } : { text: "Passed", tone: "ok" };
}

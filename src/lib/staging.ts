import type { StoreKind } from "./stores";

// Staging on the Stores page: where each lot is on its way into a bin, and the pack size its labels start from. Pure, so the list,
// the Count & label panel and the tests share them.

export interface StageTrack { steps: string[]; at: number; blocked: boolean; note: string }

/**
 * The steps a lot takes from arrival to a bin, and the one it is on. Bought material: PO, IQC at the dock, GRN, then the store
 * counts, labels and bins it (one step on this screen). Regrind and other returns: received, QA, weighed, labelled, binned. WIP: moulded,
 * first QC, counted, labelled, binned.
 */
export function stageOf(store: StoreKind, lot: { qc: string; count: "OPEN" | "SUBMITTED" | null; returned: boolean }): StageTrack {
  const steps = store === "REGRIND" || lot.returned ? ["Received", "QA", "Weigh", "Label", "Bin"]
    : store === "WIP" || store === "FG" ? ["Moulded", "First QC", "Count", "Label", "Bin"]
    // A lot QA still has to decide on, or rejected, after its GRN: received before the check moved to the dock, or stopped by QA.
    : lot.qc === "PENDING_QC" || lot.qc === "REJECTED" ? ["PO", "GRN", "IQC", "Count", "Label", "Bin"] : ["PO", "IQC", "GRN", "Count", "Label", "Bin"];
  const count = steps.length - 3, qcAt = steps.findIndex((s) => s === "QA" || s.endsWith("QC")); // for bought material the GRN stands between the two
  if (lot.qc === "PENDING_QC") return { steps, at: qcAt, blocked: false, note: "Waiting for QC" };
  if (lot.qc === "REJECTED") return { steps, at: qcAt, blocked: true, note: "Rejected: send back" };
  if (lot.count === "SUBMITTED") return { steps, at: count, blocked: true, note: "Count difference not confirmed yet" };
  return { steps, at: count, blocked: false, note: lot.qc === "DEVIATED" ? "Passed on deviation" : "Released: count and label" };
}

/**
 * What one label should hold before anyone changes it: the item's own pack size when it has one (resin 25 kg sacks), else a size
 * that suits the unit: 25 kg sacks (5 kg bags for regrind or a small lot), 500 or 100 nos, 12 cans, 50 pairs, 10 of anything else.
 */
export function defaultPackSize(uom: string, qty: number, opts: { packSize?: number | null; regrind?: boolean } = {}): number {
  if (opts.packSize && opts.packSize > 0) return opts.packSize;
  const u = uom.trim().toUpperCase();
  if (u === "KG" || u === "KGS") return opts.regrind || qty < 25 ? 5 : 25;
  if (u === "NOS" || u === "NO" || u === "PCS") return qty >= 1000 ? 500 : 100;
  if (u === "CANS" || u === "CAN") return 12;
  if (u === "PAIRS" || u === "PAIR") return 50;
  return 10;
}

/** Hours a lot has waited, and whether that is over a day (shown amber). */
export function waitingOf(receivedAt: Date, now = new Date()) {
  const h = Math.max(0, Math.floor((now.getTime() - receivedAt.getTime()) / 3_600_000));
  return { hours: h, late: h >= 24, label: h < 1 ? "under 1 h" : h < 24 ? `${h} h` : `${Math.floor(h / 24)} d ${h % 24} h` };
}

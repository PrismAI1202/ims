import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";
import type { QcStageKey } from "./quality";

type Tx = Prisma.TransactionClient;

// Editing a QC decision: it is taken back, so the lot (or the press rejects) waits at its check again, and the inspector accepts or
// rejects it afresh on a new report. The old report stays in the log, marked as edited. The ledger is never rewritten: what the
// decision took out of stock comes back as new rows (refType QC_EDIT). A decision whose stock has moved on can't be taken back.

export const QC_EDIT = "QC_EDIT";

/** What a Final QC or PDI decision changed beyond its ledger rows (QcInspection.undo). */
export interface QcUndo {
  pdiStatus?: "NOT_REQUIRED" | "PENDING" | "RELEASED" | "HOLD";
  /** What the lot was before, as parts accepted on deviation make it DEVIATED. Missing on older reports, which never changed it. */
  qcStatus?: "PENDING_QC" | "APPROVED" | "REJECTED" | "DEVIATED";
  /** Final QC: the lot at assembly, and where the good parts went from and to. */
  sourceLotId?: string; fromLocationId?: string; toLocationId?: string | null;
  /** PDI: boxes that failed, and boxes that were opened. */
  rejected?: string[]; opened?: string[];
  /** PDI: the boxes QA opened for the sample. */
  sample?: string[];
}

const sum = (xs: { qty: unknown }[]) => Math.round(xs.reduce((a, x) => a + Number(x.qty), 0) * 1000) / 1000;

async function add(tx: Tx, lotId: string, locationId: string, qty: number, type: "SCRAP" | "REGRIND_IN" | "RETURN" | "TRANSFER", report: string, userId?: string) {
  if (qty < 0) {
    const took = await tx.stockBalance.updateMany({ where: { lotId, locationId, qty: { gte: -qty } }, data: { qty: { increment: qty } } });
    if (took.count !== 1) throw new DomainError("The stock of this report has just moved. Refresh the page.");
  } else {
    await tx.stockBalance.upsert({ where: { lotId_locationId: { lotId, locationId } }, update: { qty: { increment: qty } }, create: { lotId, locationId, qty } });
  }
  await tx.stockTransaction.create({ data: { type, lotId, locationId, qty, refType: QC_EDIT, refId: report, note: `QC decision ${report} taken back`, userId } });
}

/** The bought-out parts taken out of the failed parts are in them again: their lots go away like the regrind. */
async function undoBops(tx: Tx, taken: { lotId: string | null }[], report: string, userId?: string) {
  for (const t of taken) if (t.lotId) await undoReturned(tx, t.lotId, "RETURN", report, userId);
}

/** The lot made from failed parts (regrind, or what was taken out of them) goes away again, as long as nobody has touched it. */
async function undoReturned(tx: Tx, lotId: string, type: "REGRIND_IN" | "RETURN", report: string, userId?: string) {
  const lot = await tx.lot.findUniqueOrThrow({ where: { id: lotId }, include: { balances: { where: { qty: { gt: 0 } } } } });
  const [moves, counts] = await Promise.all([tx.stockTransaction.count({ where: { lotId } }), tx.stockCountLine.count({ where: { lotId, count: { status: { in: ["OPEN", "SUBMITTED"] } } } })]);
  if (moves !== 1 || counts > 0 || lot.balances.length !== 1 || sum(lot.balances) !== Number(lot.receivedQty)) {
    throw new DomainError(`The store has already handled ${type === "RETURN" ? "the parts taken out" : "the regrind"} from this check (lot ${lot.lotNumber}), so this QC can't be edited.`);
  }
  await add(tx, lotId, lot.balances[0].locationId, -Number(lot.receivedQty), type, report, userId);
}

/** IQC: the part that failed joins its lot again, as long as the store hasn't sent any of it back and QA hasn't looked at it again. */
async function rejoinFailed(tx: Tx, toId: string, lotId: string, report: string, userId?: string) {
  const lot = await tx.lot.findUniqueOrThrow({ where: { id: lotId }, include: { balances: { where: { qty: { gt: 0 } } }, inspections: true } });
  if (lot.qcStatus !== "REJECTED" || lot.inspections.length !== 1 || lot.inspections[0].reopenedAt || sum(lot.balances) !== Number(lot.receivedQty)) {
    throw new DomainError(`The part that failed (lot ${lot.lotNumber}) has already been sent back, scrapped or checked again, so this QC can't be edited.`);
  }
  for (const b of lot.balances) {
    await add(tx, lotId, b.locationId, -Number(b.qty), "TRANSFER", report, userId);
    await add(tx, toId, b.locationId, Number(b.qty), "TRANSFER", report, userId);
  }
  await tx.qcInspection.update({ where: { id: lot.inspections[0].id }, data: { reopenedAt: new Date(), reopenedById: userId } });
}

/** A lot rejected before its GRN: it has no ledger row at all. */
const refused = async (tx: Tx, lotId: string) => !!(await tx.lot.findFirst({ where: { id: lotId, qcStatus: "REJECTED", txns: { none: {} } }, select: { id: true } }));

async function reopenReport(tx: Tx, stage: QcStageKey, id: string, userId?: string): Promise<string> {
  const r = await tx.qcInspection.findFirst({ where: { id, stage }, include: { lot: true, bopsOut: { select: { lotId: true } } } });
  if (!r) throw new DomainError("Unknown QC report.");
  if (r.reopenedAt) throw new DomainError("This QC was already edited. Its newer report is in the log.");
  // Rejected at the dock: it never came into stock, so there is nothing here to check again.
  if (stage === "IQC" && (r.rejectLotId ? await refused(tx, r.rejectLotId) : await refused(tx, r.lotId))) throw new DomainError(`What was rejected at the dock never came into stock and is on a return note, so this QC can't be edited.`);
  const { lot } = r, report = r.reportNumber ?? r.id, undo = (r.undo ?? {}) as QcUndo;
  if (await tx.qcInspection.count({ where: { lotId: lot.id, id: { not: r.id }, reopenedAt: null, inspectedAt: { gt: r.inspectedAt } } })) {
    throw new DomainError(`Lot ${lot.lotNumber} has been checked again since. Edit the later report instead.`);
  }
  if (stage === "FINAL_QC" && !(undo.sourceLotId && undo.fromLocationId)) throw new DomainError("This report was made before QC could be edited, so it can't be taken back.");
  if (await tx.stockCountLine.count({ where: { lotId: lot.id, count: { status: { in: ["OPEN", "SUBMITTED"] } } } })) {
    throw new DomainError(`The store is counting lot ${lot.lotNumber}. Edit this QC once that count is decided.`);
  }
  // Anything that happened to the lot since the decision. PDI leaves a lot in its bin, so there a move between bins doesn't matter.
  const since = await tx.stockTransaction.findMany({ where: { lotId: lot.id, createdAt: { gt: r.inspectedAt }, type: { notIn: ["GRN_IN", "PRODUCTION_IN"] }, OR: [{ refId: null }, { refId: { not: report } }] }, select: { type: true, qty: true } });
  if (since.some((t) => t.type === "RTV_OUT")) throw new DomainError(`Lot ${lot.lotNumber} has already gone back to the supplier, so this QC can't be edited.`);
  if (stage === "PDI" ? sum(since) !== 0 : since.length > 0) {
    throw new DomainError(stage === "PDI" ? `Some of lot ${lot.lotNumber} has already left the FG store, so this QC can't be edited.` : `The store has already counted or moved lot ${lot.lotNumber}, so this QC can't be edited.`);
  }

  const claimed = await tx.qcInspection.updateMany({ where: { id: r.id, reopenedAt: null }, data: { reopenedAt: new Date(), reopenedById: userId } });
  if (claimed.count !== 1) throw new DomainError("This QC was just edited by someone else. Refresh the page.");

  const from = undo.sourceLotId ?? lot.id;
  if (r.rejectLotId && stage === "IQC") await rejoinFailed(tx, lot.id, r.rejectLotId, report, userId);
  else if (r.rejectLotId) await undoReturned(tx, r.rejectLotId, "REGRIND_IN", report, userId);
  await undoBops(tx, r.bopsOut, report, userId);
  for (const t of await tx.stockTransaction.findMany({ where: { lotId: from, refId: report, type: "SCRAP", refType: { not: QC_EDIT } } })) {
    await add(tx, from, t.locationId!, -Number(t.qty), "SCRAP", report, userId);
  }

  if (stage === "IQC" || stage === "FIRST_QC") {
    await tx.lot.update({ where: { id: lot.id }, data: { qcStatus: "PENDING_QC" } });
    return lot.lotNumber;
  }
  if (stage === "FINAL_QC") {
    const good = Number(r.passQty ?? 0);
    if (good > 0) {
      await add(tx, lot.id, undo.toLocationId!, -good, "TRANSFER", report, userId);
      await add(tx, from, undo.fromLocationId!, good, "TRANSFER", report, userId);
    }
    // All of it had been assembled, so it waits for QA again, not for assembly.
    const back = await tx.stockBalance.findUnique({ where: { lotId_locationId: { lotId: from, locationId: undo.fromLocationId! } } });
    if (back) await tx.stockBalance.update({ where: { id: back.id }, data: { assembledQty: Math.min(Number(back.qty), Number(back.assembledQty) + Number(r.failQty ?? 0) + (from === lot.id ? 0 : good)) } });
    if (from === lot.id) {
      await tx.lot.update({ where: { id: lot.id }, data: { pdiStatus: undo.pdiStatus ?? "PENDING", pdiNote: null, pdiById: null, pdiAt: null, qcStatus: undo.qcStatus } });
      return lot.lotNumber;
    }
    return (await tx.lot.findUniqueOrThrow({ where: { id: from } })).lotNumber;
  }

  // PDI: failed and opened boxes are boxes again, and the lot waits for release.
  if (await tx.fgBox.count({ where: { lotId: lot.id, status: "IN_STOCK", dispatchId: { not: null } } })) {
    throw new DomainError(`Boxes of lot ${lot.lotNumber} are on a dispatch. Take them off the load first.`);
  }
  const back = [...(undo.rejected ?? []), ...(undo.opened ?? [])];
  if (back.length) await tx.fgBox.updateMany({ where: { id: { in: back } }, data: { status: "IN_STOCK" } });
  const [held, boxed] = await Promise.all([
    tx.stockBalance.findMany({ where: { lotId: lot.id, qty: { gt: 0 } } }), tx.fgBox.groupBy({ by: ["locationId"], where: { lotId: lot.id, status: "IN_STOCK" }, _sum: { qty: true } }),
  ]);
  if (back.length && boxed.some((b) => (b._sum.qty ?? 0) > Number(held.find((h) => h.locationId === b.locationId)?.qty ?? 0))) {
    throw new DomainError("The parts of the boxes you opened have been packed again or moved, so this QC can't be edited.");
  }
  await tx.lot.update({ where: { id: lot.id }, data: { pdiStatus: undo.pdiStatus === "HOLD" ? "HOLD" : "PENDING", pdiNote: null, pdiById: null, pdiAt: null, qcStatus: undo.qcStatus } });
  return lot.lotNumber;
}

/** A decision about press rejects: the parts wait for one again. */
async function reopenPress(tx: Tx, id: string, userId?: string): Promise<string> {
  const d = await tx.scrapDisposition.findUnique({ where: { id }, include: { booking: true, bopsOut: { select: { lotId: true } } } });
  if (!d) throw new DomainError("Unknown QC report.");
  const claimed = await tx.scrapDisposition.updateMany({ where: { id, reopenedAt: null }, data: { reopenedAt: new Date(), reopenedById: userId } });
  if (claimed.count !== 1) throw new DomainError("This QC was already edited. Its newer decision is in the log.");
  if (d.regrindLotId) await undoReturned(tx, d.regrindLotId, "REGRIND_IN", d.booking.bookingNumber, userId);
  await undoBops(tx, d.bopsOut, d.booking.bookingNumber, userId);
  return `B:${d.bookingId}`;
}

const reopen = (tx: Tx, i: { stage: QcStageKey; id: string; press: boolean; userId?: string }) => (i.press ? reopenPress(tx, i.id, i.userId) : reopenReport(tx, i.stage, i.id, i.userId));

/** Takes a decision back. Returns the key of the row that now waits at the check (a lot number, or `B:<bookingId>`). */
export async function reopenQc(input: { stage: QcStageKey; id: string; press: boolean; userId?: string }, db: PrismaClient = defaultDb): Promise<string> {
  return db.$transaction((tx) => reopen(tx, input));
}

/** Why a decision can't be taken back, or null if it can: the same steps, tried and rolled back. */
export async function whyNotReopen(input: { stage: QcStageKey; id: string; press: boolean }, db: PrismaClient = defaultDb): Promise<string | null> {
  const tried = new Error("rolled back");
  try {
    await db.$transaction(async (tx) => { await reopen(tx, input); throw tried; });
  } catch (e) {
    if (e === tried) return null;
    if (e instanceof DomainError) return e.message;
    throw e;
  }
  return null;
}

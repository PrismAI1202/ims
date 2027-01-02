import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { storedAnswers, type CheckAnswer } from "@/lib/qc-checks";
import { ARRIVAL_RANK, dueState, iqcProblem, splitOf, type ArrivalState, type IqcDecision } from "@/lib/receive";
import { plantDay } from "@/lib/plant-time";
import { DomainError, nextNumber, postGrnIn } from "./inventory";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

// Receive goods: a truck arrives against a PO (a gate entry with its lines), QA checks each lot at the dock, and the store raises the GRN
// for what passed. Until the GRN nothing is in stock and the PO still waits for it all. What failed never comes into stock: it goes on a
// return note with its debit note, and the PO keeps waiting for it. The lots, the QC reports and the returns are all written with the GRN.

const CLOSED_PO: Record<string, string> = { DRAFT: "still a draft", PENDING_APPROVAL: "waiting for approval", CLOSED: "closed", CANCELLED: "cancelled", REJECTED: "rejected" };
async function openPo(tx: Tx, id: string) {
  const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { lines: { include: { item: true } } } });
  if (!po) throw new DomainError("Choose the PO the goods came on.", ["poId"]);
  if (po.status !== "APPROVED" && po.status !== "PARTIAL") throw new DomainError(`${po.poNumber} is ${CLOSED_PO[po.status] ?? po.status}, so nothing can be received on it.`, ["poId"]);
  return po;
}
/** The delivery, as long as it is still at the dock. */
async function atDock(tx: Tx, id: string) {
  const gate = await tx.gateEntry.findUnique({ where: { id }, include: { lines: { orderBy: { seq: "asc" } } } });
  if (!gate) throw new DomainError("Unknown delivery.");
  if (gate.status !== "OPEN") throw new DomainError(gate.status === "DONE" ? `${gate.entryNumber} is finished, so it can't be changed.` : `${gate.entryNumber} was cancelled.`);
  return gate;
}

// ───────── 1 Arrival ─────────

export interface ArrivalPaper { vehicleNumber: string; invoiceNumber: string; dcNumber?: string; coaUrl?: string; paperUrl?: string }
function paper(p: ArrivalPaper) {
  const vehicleNumber = p.vehicleNumber.trim().toUpperCase(), invoiceNumber = p.invoiceNumber.trim();
  if (!vehicleNumber) throw new DomainError("Enter the vehicle or container number.", ["vehicleNumber"]);
  if (!invoiceNumber) throw new DomainError("Enter the supplier's invoice number.", ["invoiceNumber"]);
  return { vehicleNumber, invoiceNumber, dcNumber: p.dcNumber?.trim() || null };
}
const sameInvoice = (tx: Tx, poId: string, invoiceNumber: string, not?: string) =>
  tx.gateEntry.findFirst({ where: { poId, status: "OPEN", id: { not }, invoiceNumber: { equals: invoiceNumber, mode: "insensitive" } } });

/** A truck is at the dock. `dcQty` is what the supplier's paper says; an item that isn't on the truck is left out. */
export async function recordArrival(input: ArrivalPaper & { poId: string; lines: { poLineId: string; dcQty?: number }[]; userId?: string }, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const po = await openPo(tx, input.poId), p = paper(input);
    if (!input.lines.length) throw new DomainError("Tick what came on the truck.", ["line"]);
    for (const l of input.lines) {
      if (!po.lines.some((x) => x.id === l.poLineId)) throw new DomainError(`That item isn't on ${po.poNumber}. Refresh the page.`);
      if (l.dcQty !== undefined && !(l.dcQty > 0)) throw new DomainError("The quantity on the challan must be above 0.", [`dc_${l.poLineId}`]);
    }
    const twice = await sameInvoice(tx, po.id, p.invoiceNumber);
    if (twice) throw new DomainError(`Invoice ${p.invoiceNumber} is already at the dock as ${twice.entryNumber}.`, ["invoiceNumber"]);
    return tx.gateEntry.create({
      data: {
        ...p, entryNumber: await nextNumber(tx, "GE", "gateEntry"), poId: po.id, coaUrl: input.coaUrl, paperUrl: input.paperUrl, createdById: input.userId, status: "OPEN",
        lines: { create: input.lines.map((l, i) => ({ poLineId: l.poLineId, seq: i + 1, dcQty: l.dcQty })) },
      },
    });
  });
}

/** Corrects the arrival's papers while it is at the dock. A file left out stays. */
export async function updateArrival(id: string, input: ArrivalPaper, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const gate = await atDock(tx, id), p = paper(input);
    const twice = await sameInvoice(tx, gate.poId!, p.invoiceNumber, id);
    if (twice) throw new DomainError(`Invoice ${p.invoiceNumber} is already at the dock as ${twice.entryNumber}.`, ["invoiceNumber"]);
    return tx.gateEntry.update({ where: { id }, data: { ...p, coaUrl: input.coaUrl, paperUrl: input.paperUrl } });
  });
}

/** The truck is sent away, or was entered by mistake. Nothing was in stock, so only the entry and the reason stay. */
export async function cancelArrival(id: string, reason: string, userId?: string, db: Db = defaultDb) {
  if (reason.trim().length < 3) throw new DomainError("Say why the delivery is cancelled.", ["reason"]);
  return db.$transaction(async (tx) => {
    await atDock(tx, id);
    await tx.gateLine.deleteMany({ where: { gateEntryId: id } });
    return tx.gateEntry.update({ where: { id }, data: { status: "CANCELLED", cancelReason: reason.trim(), closedAt: new Date(), closedById: userId } });
  });
}

/** A second supplier lot of the same item, to be counted and checked on its own. */
export async function addLot(gateLineId: string, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const line = await tx.gateLine.findUnique({ where: { id: gateLineId } });
    if (!line) throw new DomainError("This item is no longer on the delivery. Refresh the page.");
    const gate = await atDock(tx, line.gateEntryId);
    return tx.gateLine.create({ data: { gateEntryId: gate.id, poLineId: line.poLineId, seq: Math.max(...gate.lines.map((l) => l.seq)) + 1 } });
  });
}

/** An item that turned out not to be on the truck. */
export async function dropLine(gateLineId: string, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const line = await tx.gateLine.findUnique({ where: { id: gateLineId } });
    if (!line) throw new DomainError("This item is no longer on the delivery. Refresh the page.");
    const gate = await atDock(tx, line.gateEntryId);
    if (gate.lines.length === 1) throw new DomainError("It is the only item on this delivery. Cancel the delivery instead.");
    await tx.gateLine.delete({ where: { id: line.id } });
    return gate;
  });
}

// ───────── 2 IQC ─────────

export interface DockCheck {
  gateLineId: string; countedQty: number; supplierLotNo: string; make?: string; packs?: number;
  decision: IqcDecision; /** Of a lot that passes: what goes back to the supplier. */ failedQty?: number; remarks?: string;
  coaUrl?: string; checks: CheckAnswer[]; preset?: { id: string; name: string; needsCoa?: boolean } | null; userId?: string;
}

/** QA's answer for one lot on a delivery. It can be given again until the GRN. Returns what is left to check. */
export async function checkAtDock(input: DockCheck, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const line = await tx.gateLine.findUnique({ where: { id: input.gateLineId }, include: { poLine: { include: { item: true, po: true } } } });
    if (!line) throw new DomainError("This item is no longer on the delivery. Refresh the page.");
    const gate = await atDock(tx, line.gateEntryId), { item, po } = line.poLine, counted = r3(input.countedQty), failed = input.decision === "REJECTED" ? 0 : r3(input.failedQty ?? 0);
    if (!(counted > 0)) throw new DomainError("Count what came and enter it.", ["countedQty"]);
    if (item.uom === "NOS" && !Number.isInteger(counted)) throw new DomainError("Enter whole numbers of parts.", ["countedQty"]);
    if (!input.supplierLotNo.trim()) throw new DomainError("Enter the supplier's lot or heat number.", ["supplierLotNo"]);
    if (input.packs !== undefined && (!Number.isInteger(input.packs) || input.packs < 1)) throw new DomainError("Enter the packs as a whole number.", ["packs"]);
    if (!input.checks.length) throw new DomainError("Answer every check.");
    const wrong = iqcProblem({ decision: input.decision, checks: input.checks, qty: counted, uom: item.uom, failed });
    if (wrong) throw new DomainError(wrong.message, wrong.fields);
    const remarks = input.remarks?.trim() || undefined, notOk = input.checks.filter((c) => !c.ok);
    if (input.decision === "DEVIATED" && (remarks?.length ?? 0) < 3) throw new DomainError("A deviation needs its reason.", ["remarks"]);
    if ((input.decision === "REJECTED" || failed > 0) && !notOk.length && (remarks?.length ?? 0) < 3) throw new DomainError("Say why it is rejected. It goes on the debit note.", ["remarks"]);
    const coaUrl = input.coaUrl?.trim() || line.coaUrl || undefined;
    if (input.decision !== "REJECTED" && (po.segment === "AUTOMOTIVE" || item.requiresCoa || input.preset?.needsCoa) && !gate.coaUrl && !coaUrl) {
      throw new DomainError(`${item.code} can't pass without the supplier's COA. Attach it, or reject the lot.`, ["coaFile", "coaUrl"]);
    }
    await tx.gateLine.update({
      where: { id: line.id },
      data: {
        countedQty: counted, failedQty: failed, supplierLotNo: input.supplierLotNo.trim(), make: input.make?.trim() || null, packs: input.packs ?? null, decision: input.decision, remarks: remarks ?? null, coaUrl,
        checks: input.checks.map((c) => ({ ...c })), presetId: input.preset?.id ?? null, presetName: input.preset?.name ?? null, checkedAt: new Date(), checkedById: input.userId,
      },
    });
    const left = gate.lines.filter((l) => l.id !== line.id && !l.decision);
    return { gateId: gate.id, entryNumber: gate.entryNumber, code: item.code, uom: item.uom, ...splitOf({ counted, decision: input.decision, failed }), next: left[0]?.id ?? null, left: left.length };
  });
}

// ───────── 3 GRN ─────────

/** The words on the debit note: QA's own, else the checks that failed. */
const whyFailed = (l: { remarks: string | null; checks: unknown }) =>
  l.remarks || storedAnswers(l.checks).filter((c) => !c.ok).map((c) => `${c.label}${c.value ? ` ${c.value}` : ""}`).join(", ") || "Failed incoming quality check";

export interface ReceiveInput {
  gateId: string; /** Lines whose rejected goods stay here in the reject area; the rest leave on the same truck. */ holdLines?: string[];
  overReason?: string; /** The balance isn't expected any more. */ closeShort?: boolean; userId?: string;
}

/** Finishes a delivery: the GRN and stock for what passed, a return with its debit note for what didn't, and a QC report per lot. */
export async function receiveDelivery(input: ReceiveInput, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const gate = await atDock(tx, input.gateId), po = await openPo(tx, gate.poId!);
    const left = gate.lines.filter((l) => !l.decision);
    if (left.length) throw new DomainError(`QA still has ${left.length} item${left.length === 1 ? "" : "s"} to check on this delivery.`);
    const claimed = await tx.gateEntry.updateMany({ where: { id: gate.id, status: "OPEN" }, data: { status: "DONE", closedAt: new Date(), closedById: input.userId } });
    if (claimed.count !== 1) throw new DomainError("Someone else has just finished this delivery. Refresh the page.");

    const rows = gate.lines.map((l) => ({ ...l, ...splitOf({ counted: Number(l.countedQty), decision: l.decision as IqcDecision, failed: Number(l.failedQty ?? 0) }), poLine: po.lines.find((p) => p.id === l.poLineId)! }));
    const good = rows.filter((l) => l.accepted > 0);
    const posted = good.length ? await postGrnIn(tx, {
      poId: po.id, gateEntryId: gate.id, coaUrl: gate.coaUrl ?? good.find((l) => l.coaUrl)?.coaUrl ?? undefined, overReason: input.overReason, userId: input.userId,
      lines: good.map((l) => ({ poLineId: l.poLineId, qty: l.accepted, supplierLotNo: l.supplierLotNo!, make: l.make ?? undefined, bags: l.packs ? Math.max(1, Math.round((l.packs * l.accepted) / Number(l.countedQty))) : undefined, qcStatus: l.decision! })),
    }) : null;

    const returns: { rtvNumber: string; debitNoteNumber: string }[] = [], lots: string[] = [];
    for (const l of rows) {
      const inStock = l.accepted > 0 ? posted!.lots[good.indexOf(l)] : null, why = whyFailed(l);
      const rejected = async (parent?: { id: string; grnLineId: string | null }) => tx.lot.create({ data: {
        lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: l.poLine.itemId, supplierLotNo: l.supplierLotNo!, make: l.make, receivedQty: l.rejected, receivedAt: gate.arrivedAt, qcStatus: "REJECTED", parentLotId: parent?.id, grnLineId: parent?.grnLineId,
      } });
      const bad = l.rejected > 0 ? await rejected(inStock ?? undefined) : null, lot = inStock ?? bad!;
      if (inStock) lots.push(inStock.lotNumber);
      const asked = { stage: "IQC" as const, checks: storedAnswers(l.checks).map((c) => ({ ...c })), presetId: l.presetId, presetName: l.presetName, coaUrl: l.coaUrl, inspectedById: l.checkedById, inspectedAt: l.checkedAt! };
      // The rejected part of a lot has a record without a number, as when part of a lot in staging fails: the report of its lot says it all.
      if (inStock && bad) await tx.qcInspection.create({ data: { ...asked, lotId: bad.id, decision: "REJECTED", passQty: 0, failQty: l.rejected, rejectAction: "RETURN", remarks: why } });
      await tx.qcInspection.create({ data: {
        ...asked, lotId: lot.id, decision: l.decision!, reportNumber: await nextNumber(tx, "QR", "qcInspection"), passQty: l.accepted, failQty: l.rejected, countedQty: l.countedQty,
        rejectAction: bad ? "RETURN" : null, rejectLotId: inStock ? bad?.id : undefined, remarks: bad ? why : l.remarks,
      } });
      await tx.gateLine.update({ where: { id: l.id }, data: { lotId: lot.id } });
      if (bad) {
        const held = input.holdLines?.includes(l.id);
        returns.push(await tx.returnToVendor.create({ data: {
          rtvNumber: await nextNumber(tx, "RTV", "returnToVendor"), debitNoteNumber: await nextNumber(tx, "DN", "returnToVendor"), supplierId: po.supplierId, lotId: bad.id, qty: l.rejected, unitPrice: l.poLine.price,
          reason: why, createdById: input.userId, sentAt: held ? null : new Date(), sentById: held ? null : input.userId,
        } }));
      }
    }
    if (input.closeShort) {
      if (!posted) throw new DomainError("Nothing was accepted, so the order stays open.");
      if (!posted.closed) await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: "CLOSED" } });
    }
    return { entryNumber: gate.entryNumber, grnNumber: posted?.grn.grnNumber ?? null, poNumber: po.poNumber, lots, returns };
  });
}

/** Rejected goods kept in the reject area have left for the supplier. */
export async function markReturnSent(id: string, userId?: string, db: Db = defaultDb) {
  const done = await db.returnToVendor.updateMany({ where: { id, sentAt: null }, data: { sentAt: new Date(), sentById: userId } });
  if (done.count !== 1) throw new DomainError("This return has already left. Refresh the page.");
  return db.returnToVendor.findUniqueOrThrow({ where: { id }, include: { supplier: true } });
}

// ───────── What the screens read ─────────

export interface ArrivalRow {
  key: string; href: string; state: ArrivalState; supplier: string; poNumber: string; entryNumber: string | null; vehicle: string | null; invoice: string | null;
  items: { code: string; name: string; qty: number; uom: string }[]; due: string | null; arrivedAt: Date | null; checked: number; total: number; /** Something of the PO came before. */ part: boolean;
}

/** Deliveries at the dock, and the POs with goods still to come. A PO with a truck at the dock shows as that truck. */
export async function arrivals(db: Db = defaultDb, now = new Date()): Promise<ArrivalRow[]> {
  const today = plantDay(now.getTime());
  const [gates, pos] = await Promise.all([
    db.gateEntry.findMany({ where: { status: "OPEN" }, orderBy: { arrivedAt: "asc" }, include: { po: { include: { supplier: true } }, lines: { orderBy: { seq: "asc" }, include: { poLine: { include: { item: true } } } } } }),
    db.purchaseOrder.findMany({ where: { status: { in: ["APPROVED", "PARTIAL"] }, gateEntries: { none: { status: "OPEN" } } }, include: { supplier: true, lines: { include: { item: true } } } }),
  ]);
  const dock = gates.map((g): ArrivalRow => {
    const checked = g.lines.filter((l) => l.decision).length;
    return {
      key: g.id, href: `/receive/${g.id}`, state: checked === g.lines.length ? "grn" : "iqc", supplier: g.po!.supplier.name, poNumber: g.po!.poNumber, entryNumber: g.entryNumber, vehicle: g.vehicleNumber, invoice: g.invoiceNumber,
      // Lots of the same item are one row: what was counted, else what the challan or the PO says.
      items: [...Map.groupBy(g.lines, (l) => l.poLineId).values()].map((ls) => {
        const { item, qty, receivedQty } = ls[0].poLine, total = (k: "countedQty" | "dcQty") => r3(ls.reduce((n, l) => n + Number(l[k] ?? 0), 0));
        return { code: item.code, name: item.name, uom: item.uom, qty: ls.every((l) => l.countedQty !== null) ? total("countedQty") : total("dcQty") || Math.max(0, r3(Number(qty) - Number(receivedQty))) };
      }),
      due: null, arrivedAt: g.arrivedAt, checked, total: g.lines.length, part: false,
    };
  });
  const due = pos.flatMap((p): ArrivalRow[] => {
    const open = p.lines.filter((l) => Number(l.receivedQty) < Number(l.qty));
    if (!open.length) return [];
    const day = open.flatMap((l) => (l.expectedDate ? [l.expectedDate.toISOString().slice(0, 10)] : [])).sort()[0] ?? null;
    return [{
      key: p.id, href: `/receive/new?po=${p.id}`, state: dueState(day, today), supplier: p.supplier.name, poNumber: p.poNumber, entryNumber: null, vehicle: null, invoice: null,
      items: open.map((l) => ({ code: l.item.code, name: l.item.name, uom: l.item.uom, qty: r3(Number(l.qty) - Number(l.receivedQty)) })), due: day, arrivedAt: null, checked: 0, total: open.length, part: p.lines.some((l) => Number(l.receivedQty) > 0),
    }];
  });
  return [...dock, ...due].sort((a, b) => ARRIVAL_RANK[a.state] - ARRIVAL_RANK[b.state] || (a.arrivedAt?.getTime() ?? 0) - (b.arrivedAt?.getTime() ?? 0) || (a.due ?? "9").localeCompare(b.due ?? "9") || a.poNumber.localeCompare(b.poNumber));
}

/** Lots at the dock QA has still to check. */
export const dockToCheck = (db: Db = defaultDb) => db.gateLine.count({ where: { decision: null, gateEntry: { status: "OPEN" } } });
/** Deliveries QA is done with, waiting for the GRN. */
export const dockToReceive = (db: Db = defaultDb) => db.gateEntry.count({ where: { status: "OPEN", lines: { some: {}, every: { decision: { not: null } } } } });

/** Returns with their debit notes: first what still stands in the reject area, then what left in the last 90 days. */
export async function returnNotes(db: Db = defaultDb, now = new Date()) {
  const rows = await db.returnToVendor.findMany({
    where: { OR: [{ sentAt: null }, { createdAt: { gte: new Date(now.getTime() - 90 * 86_400_000) } }] }, orderBy: { createdAt: "desc" }, take: 300,
    include: { supplier: true, lot: { include: { item: true } } },
  });
  return rows.map((r) => ({ id: r.id, rtvNumber: r.rtvNumber, debitNote: r.debitNoteNumber, supplier: r.supplier.name, lotNumber: r.lot.lotNumber, code: r.lot.item.code, name: r.lot.item.name, qty: Number(r.qty), uom: r.lot.item.uom, reason: r.reason, at: r.createdAt, sentAt: r.sentAt }));
}

export const qtyText = (qty: number, uom: string) => `${nf(qty)} ${uom}`;

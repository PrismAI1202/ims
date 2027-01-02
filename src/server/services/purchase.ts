import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError, mustSupply, notePoPrices } from "./inventory";
import { plantDay } from "@/lib/plant-time";

type Db = PrismaClient;

export interface PoLineInput { itemId: string; qty: number; price: number; expectedDate?: Date }

type Tx = Prisma.TransactionClient;
const OPEN = ["APPROVED", "PARTIAL"];

function checkLines(lines: PoLineInput[]) {
  if (lines.length === 0) throw new DomainError("A PO needs at least one line.");
  if (lines.some((l) => !(l.qty > 0))) throw new DomainError("Quantities must be above 0.");
  if (lines.some((l) => !(l.price >= 0))) throw new DomainError("Prices can't be negative.");
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new DomainError("Each item may appear once on a PO.");
}

async function loadEditable(db: Db | Parameters<Parameters<Db["$transaction"]>[0]>[0], poId: string) {
  const po = await db.purchaseOrder.findUnique({ where: { id: poId }, include: { lines: true, supplier: true } });
  if (!po) throw new DomainError("Unknown purchase order.");
  return po;
}

/** Goods of this PO at the dock, not on a GRN yet: the order can't go away or be closed under them. */
async function notAtDock(tx: Tx, po: { id: string; poNumber: string }) {
  if (await tx.gateEntry.count({ where: { poId: po.id, status: "OPEN" } })) throw new DomainError(`A delivery of ${po.poNumber} is at the dock. Finish it under Receive goods first.`);
}

const received = (po: { lines: { receivedQty: unknown }[] }) => po.lines.some((l) => Number(l.receivedQty) > 0);

// Replaces the lines of an order. Only possible before any goods have been received against it, because
// GRNs and lots point at the existing lines. Pass `askAgain` for someone who may not approve orders (no `po.approve`): changing an
// approved order then sends it back to the Store Incharge, as PENDING_APPROVAL. Saving without a change leaves it approved.
export async function updatePurchaseOrder(poId: string, lines: PoLineInput[], db: Db = defaultDb, askAgain?: { name: string }, price?: { reason?: string; by: { id: string; name: string } }) {
  checkLines(lines);

  return db.$transaction(async (tx) => {
    const po = await loadEditable(tx, poId);
    if (po.status !== "APPROVED" && po.status !== "DRAFT") throw new DomainError(`${po.poNumber} is ${po.status.toLowerCase()} and can't be edited.`);
    if (po.acceptedAt) throw new DomainError(`${po.poNumber} was accepted by the supplier, so it can't be edited. Amend it instead, with a reason.`);
    if (received(po) || await tx.gateLine.count({ where: { poLine: { poId } } })) throw new DomainError(`${po.poNumber} already has goods received, so it can't be edited. Amend it instead, with a reason.`);
    const items = await tx.item.findMany({ where: { id: { in: lines.map((l) => l.itemId) }, active: true } });
    if (items.length !== lines.length) throw new DomainError("A line uses an item that doesn't exist or is inactive.");

    const before = new Map(po.lines.map((l) => [l.itemId, snap(l)]));
    await mustSupply(tx, po.supplier, lines.map((l) => l.itemId).filter((id) => !before.has(id)));
    const changed = lines.length !== po.lines.length || lines.some((l) => { const b = before.get(l.itemId); return !b || !same(b, snap({ ...l, expectedDate: l.expectedDate ?? null })); });
    if (askAgain && changed && po.status === "APPROVED") {
      // The old decision was about the old lines. `sentAt` goes too: the supplier must be sent the new version once it is approved.
      await tx.purchaseOrder.update({
        where: { id: poId },
        data: { status: "PENDING_APPROVAL", requestedBy: askAgain.name, decidedAt: null, decidedById: null, decidedBy: null, rejectReason: null, sentAt: null },
      });
    }
    await tx.purchaseOrderLine.deleteMany({ where: { poId } });
    await tx.purchaseOrderLine.createMany({
      data: lines.map((l) => ({ poId, itemId: l.itemId, qty: l.qty, price: l.price, expectedDate: l.expectedDate })),
    });
    const now = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { lines: true } });
    const priceNoted = await notePoPrices(tx, now, new Map([...before].map(([itemId, l]) => [itemId, l.price])), price?.reason, price?.by ?? {});
    return { ...now, priceNoted };
  });
}

/**
 * Cancels a PO nothing has been received against. Once the supplier has accepted it, cancelling breaks an agreement, so it
 * needs a reason and is logged as an amendment (every line goes to nothing) for admins to see.
 */
export async function cancelPurchaseOrder(poId: string, db: Db = defaultDb, opts?: { reason?: string; by?: { id: string; name: string } }) {
  return db.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id: poId }, include: { lines: { include: { item: true } } } });
    if (!po) throw new DomainError("Unknown purchase order.");
    if (po.status === "CANCELLED") throw new DomainError(`${po.poNumber} is already cancelled.`);
    if (po.status === "CLOSED") throw new DomainError(`${po.poNumber} is closed.`);
    if (po.status === "REJECTED") throw new DomainError(`${po.poNumber} was rejected, so there is nothing to cancel.`);
    if (received(po)) throw new DomainError(`${po.poNumber} already has goods received. Use “Close short” to stop waiting for the rest.`);
    await notAtDock(tx, po);
    if (!po.acceptedAt) return tx.purchaseOrder.update({ where: { id: poId }, data: { status: "CANCELLED" } });
    const why = opts?.reason?.trim() ?? "";
    if (why.length < 5) throw new DomainError(`${po.poNumber} was accepted by the supplier. Say why it is being cancelled.`, ["reason"]);
    const revision = po.revision + 1;
    await tx.poAmendment.create({
      data: {
        poId, revision, reason: `Cancelled: ${why}`, createdById: opts?.by?.id, createdBy: opts?.by?.name,
        changes: po.lines.map((l) => ({ itemId: l.itemId, code: l.item.code, before: snap(l), after: null })) as unknown as Prisma.InputJsonValue,
      },
    });
    return tx.purchaseOrder.update({ where: { id: poId }, data: { status: "CANCELLED", revision } });
  });
}

// For a part-delivered order the supplier won't finish: stop expecting the balance so MRP no longer counts it as incoming.
export async function closePurchaseOrderShort(poId: string, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const po = await loadEditable(tx, poId);
    if (po.status !== "PARTIAL") throw new DomainError("Only a partly received order can be closed short.");
    await notAtDock(tx, po);
    return tx.purchaseOrder.update({ where: { id: poId }, data: { status: "CLOSED" } });
  });
}

/** Asks the supplier to expedite an open PO (or takes the request back). Only a PO still waiting for goods can be flagged. */
export async function setPoExpedite(poId: string, expedite: boolean, note: string | undefined, db: Db = defaultDb) {
  const po = await db.purchaseOrder.findUnique({ where: { id: poId } });
  if (!po) throw new DomainError("Unknown purchase order.");
  if (po.status !== "APPROVED" && po.status !== "PARTIAL") throw new DomainError(`${po.poNumber} is ${po.status.toLowerCase()}, so there is nothing to expedite.`);
  return db.purchaseOrder.update({ where: { id: poId }, data: { expedite, expediteNote: expedite ? note?.trim() || null : null } });
}

// ───────── The supplier's side: sent, accepted, amended ─────────

/** Records that the PO went out to the supplier. It can still be edited until the supplier accepts it. */
export async function markPoSent(poId: string, db: Db = defaultDb, now = new Date()) {
  const po = await db.purchaseOrder.findUnique({ where: { id: poId } });
  if (!po) throw new DomainError("Unknown purchase order.");
  if (po.status === "PENDING_APPROVAL") throw new DomainError(`${po.poNumber} is waiting for the store incharge's approval; it can go to the supplier once approved.`);
  if (!OPEN.includes(po.status)) throw new DomainError(`${po.poNumber} is ${po.status.toLowerCase()}.`);
  if (po.sentAt) throw new DomainError(`${po.poNumber} is already marked as sent.`);
  return db.purchaseOrder.update({ where: { id: poId }, data: { sentAt: now } });
}

export interface SupplierPromise {
  date?: Date;                   // one delivery date for everything still to come
  dates?: Record<string, Date>;  // or a date per line id, which wins over `date`
  note: string;                  // what the supplier said
  ack?: string;                  // their own order number
}

/**
 * Records the supplier's acceptance: the delivery date it promises for every line still to come, and a comment. Both are required.
 * The date that was asked for is kept beside the promise. From here on the lines are locked: a change is an amendment with a reason.
 */
export async function markPoAccepted(poId: string, promise: SupplierPromise, db: Db = defaultDb, now = new Date()) {
  const po = await db.purchaseOrder.findUnique({ where: { id: poId }, include: { lines: { include: { item: { select: { code: true } } } } } });
  if (!po) throw new DomainError("Unknown purchase order.");
  if (po.status === "PENDING_APPROVAL") throw new DomainError(`${po.poNumber} is waiting for the store incharge's approval; it can go to the supplier once approved.`);
  if (!OPEN.includes(po.status)) throw new DomainError(`${po.poNumber} is ${po.status.toLowerCase()}.`);
  if (po.acceptedAt) throw new DomainError(`${po.poNumber} is already accepted.`);
  const note = promise.note.trim();
  const toCome = po.lines.filter((l) => Number(l.receivedQty) < Number(l.qty)).map((l) => ({ ...l, promised: promise.dates?.[l.id] ?? promise.date }));
  const today = plantDay(now.getTime());
  for (const l of toCome) {
    const field = promise.dates ? `date_${l.id}` : "date";
    if (!l.promised || Number.isNaN(l.promised.getTime())) throw new DomainError(`Enter the date the supplier will deliver${promise.dates ? ` ${l.item.code}` : ""}.`, [field]);
    if (l.promised.toISOString().slice(0, 10) < today) throw new DomainError("The delivery date can't be in the past.", [field]);
  }
  if (note.length < 3) throw new DomainError("Write what the supplier said, for example \"confirmed by phone, full quantity\".", ["note"]);
  const later = toCome.filter((l) => l.expectedDate && l.promised! > l.expectedDate).map((l) => ({ code: l.item.code, asked: l.expectedDate!, promised: l.promised! }));
  const accepted = await db.$transaction(async (tx) => {
    // Claimed first, so two people pressing at once can't both record a promise.
    const claim = await tx.purchaseOrder.updateMany({ where: { id: poId, acceptedAt: null }, data: { sentAt: po.sentAt ?? now, acceptedAt: now, supplierAck: promise.ack?.trim() || null, supplierNote: note } });
    if (claim.count === 0) throw new DomainError(`${po.poNumber} is already accepted.`);
    for (const l of toCome) await tx.purchaseOrderLine.update({ where: { id: l.id }, data: { askedDate: l.expectedDate, expectedDate: l.promised } });
    return tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId } });
  });
  return { ...accepted, later };
}

export interface LineSnap { qty: number; price: number; date: string | null }
export interface AmendChange { itemId: string; code: string; before: LineSnap | null; after: LineSnap | null }

const snap = (l: { qty: unknown; price: unknown; expectedDate: Date | null | undefined }): LineSnap =>
  ({ qty: Number(l.qty), price: Number(l.price), date: l.expectedDate ? l.expectedDate.toISOString().slice(0, 10) : null });
const same = (a: LineSnap, b: LineSnap) => a.qty === b.qty && a.price === b.price && a.date === b.date;

/**
 * Changes an accepted PO. The lines are updated in place (GRNs point at them), each change is kept as revision R1, R2…
 * with the reason and every line before and after, and the amendment waits for an admin to mark it seen.
 * A line with goods received can't go below what was received or be removed.
 */
export async function amendPurchaseOrder(
  poId: string, lines: PoLineInput[], reason: string, by: { id: string; name: string }, db: Db = defaultDb,
) {
  checkLines(lines);
  const why = reason.trim();
  if (why.length < 5) throw new DomainError("Say why the PO is being amended (at least a few words).", ["reason"]);
  return db.$transaction(async (tx: Tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id: poId }, include: { supplier: true, lines: { include: { item: true } } } });
    if (!po) throw new DomainError("Unknown purchase order.");
    if (!OPEN.includes(po.status)) throw new DomainError(`${po.poNumber} is ${po.status.toLowerCase()} and can't be amended.`);
    // Goods that arrived say the supplier took the order, whether or not anyone recorded it.
    if (!po.acceptedAt && !received(po)) throw new DomainError(`${po.poNumber} isn't accepted by the supplier yet, so edit it directly.`);
    const items = await tx.item.findMany({ where: { id: { in: lines.map((l) => l.itemId) } } });
    const code = new Map(items.map((i) => [i.id, i.code]));
    if (lines.some((l) => !code.has(l.itemId))) throw new DomainError("A line uses an item that doesn't exist.");
    await mustSupply(tx, po.supplier, lines.map((l) => l.itemId).filter((id) => !po.lines.some((o) => o.itemId === id)));
    const want = new Map(lines.map((l) => [l.itemId, l]));
    const changes: AmendChange[] = [];

    for (const old of po.lines) {
      const got = Number(old.receivedQty);
      const next = want.get(old.itemId);
      if (!next) {
        if (got > 0) throw new DomainError(`${old.item.code} already has ${got} received, so it can't be removed. Reduce it to ${got} instead.`);
        if (await tx.gateLine.count({ where: { poLineId: old.id } })) throw new DomainError(`${old.item.code} has already come on a delivery, so it can't be removed from the order.`);
        changes.push({ itemId: old.itemId, code: old.item.code, before: snap(old), after: null });
        await tx.purchaseOrderLine.delete({ where: { id: old.id } });
        continue;
      }
      if (next.qty < got) throw new DomainError(`${old.item.code} already has ${got} received; the quantity can't go below that.`);
      const after = snap({ qty: next.qty, price: next.price, expectedDate: next.expectedDate ?? null });
      if (same(snap(old), after)) continue;
      changes.push({ itemId: old.itemId, code: old.item.code, before: snap(old), after });
      await tx.purchaseOrderLine.update({ where: { id: old.id }, data: { qty: next.qty, price: next.price, expectedDate: next.expectedDate ?? null } });
    }
    for (const l of lines) {
      if (po.lines.some((o) => o.itemId === l.itemId)) continue;
      changes.push({ itemId: l.itemId, code: code.get(l.itemId)!, before: null, after: snap({ qty: l.qty, price: l.price, expectedDate: l.expectedDate ?? null }) });
      await tx.purchaseOrderLine.create({ data: { poId, itemId: l.itemId, qty: l.qty, price: l.price, expectedDate: l.expectedDate } });
    }
    if (changes.length === 0) throw new DomainError("Nothing was changed, so there is nothing to amend.");

    const revision = po.revision + 1;
    // Cutting the open lines down to what has arrived finishes the order.
    const now = await tx.purchaseOrderLine.findMany({ where: { poId } });
    const done = now.every((l) => Number(l.receivedQty) >= Number(l.qty)) && now.some((l) => Number(l.receivedQty) > 0);
    await tx.purchaseOrder.update({ where: { id: poId }, data: { revision, ...(done ? { status: "CLOSED" } : {}) } });
    const amendment = await tx.poAmendment.create({
      data: { poId, revision, reason: why, changes: changes as unknown as Prisma.InputJsonValue, createdById: by.id, createdBy: by.name },
    });
    return { po: { id: po.id, poNumber: po.poNumber, supplierId: po.supplierId }, amendment, changes };
  });
}

/** An admin has looked at the amendment. */
export async function reviewAmendment(id: string, by: { id: string; name: string }, db: Db = defaultDb, now = new Date()) {
  const a = await db.poAmendment.findUnique({ where: { id } });
  if (!a) throw new DomainError("Unknown amendment.");
  if (a.reviewedAt) throw new DomainError("That amendment is already marked as seen.");
  return db.poAmendment.update({ where: { id }, data: { reviewedAt: now, reviewedById: by.id, reviewedBy: by.name } });
}

/** Where a PO stands with its supplier, for the list and the PO page. */
export function supplierStage(po: { status: string; sentAt: Date | null; acceptedAt: Date | null; revision: number }) {
  if (!OPEN.includes(po.status)) return null;
  if (po.acceptedAt) return po.revision > 0 ? `Accepted · R${po.revision}` : "Accepted";
  return po.sentAt ? "Sent, not accepted" : "Not sent";
}

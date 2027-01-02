import { storeOfLocation } from "@/lib/stores";
import { Prisma, type PrismaClient, type QcStatus } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { checkFifo, suggestPicks, type PickableLot } from "./fifo";
import { whyNotFg } from "./assembly-parts";
import { applyDuePrices } from "./prices";
import { holding, holdingParts } from "@/lib/qc-presets";
import { gradeLimit } from "./bom-math";
import type { CheckAnswer } from "@/lib/qc-checks";

const r3 = (n: number) => Math.round(n * 1000) / 1000;

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

export class DomainError extends Error {
  /** `fields`: names of the form inputs the message is about, so the page can highlight them. */
  constructor(message: string, public fields: string[] = []) {
    super(message);
    this.name = "DomainError";
  }
}

export async function nextNumber(
  tx: Tx, prefix: string,
  table: "purchaseOrder" | "grn" | "gateEntry" | "materialRequest" | "lot" | "productionBooking" | "fgBox" | "dispatch"
    | "stockCount" | "returnToVendor" | "qcInspection" | "pdir" | "buyRequest",
) {
  const count = await (tx[table] as unknown as { count: () => Promise<number> }).count();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  return `${prefix}-${stamp}-${String(count + 1).padStart(4, "0")}`;
}

// ───────── Purchase orders ─────────

/** The next supplier PO number: PO-YYMMDD-NNN, the day it is raised and a running number within that day (001, 002, …).
 *  Read inside the transaction that creates the PO, so a batch of POs in one transaction numbers on from each other. */
export async function nextPoNumber(tx: Pick<Tx, "purchaseOrder">, now = new Date()): Promise<string> {
  const prefix = `PO-${now.toISOString().slice(2, 10).replace(/-/g, "")}-`;
  const today = await tx.purchaseOrder.findMany({ where: { poNumber: { startsWith: prefix } }, select: { poNumber: true } });
  const max = today.reduce((m, p) => Math.max(m, Number(p.poNumber.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

/** A PO holds only what its supplier supplies: items with a price on file for them. Anything else needs that price first. */
export async function mustSupply(tx: Tx, supplier: { id: string; name: string }, itemIds: string[]) {
  const listed = new Set((await tx.priceMaster.findMany({ where: { supplierId: supplier.id, itemId: { in: itemIds } }, select: { itemId: true } })).map((p) => p.itemId));
  const not = itemIds.filter((id) => !listed.has(id));
  if (!not.length) return;
  const codes = (await tx.item.findMany({ where: { id: { in: not } }, select: { code: true }, orderBy: { code: "asc" } })).map((i) => i.code).join(", ");
  throw new DomainError(`${supplier.name} has no price on file for ${codes}. Ask for one on the supplier's page first.`, ["itemId"]);
}

export interface CreatePoInput {
  supplierId: string;
  segment: "AUTOMOTIVE" | "NON_AUTOMOTIVE";
  lines: { itemId: string; qty: number; price?: number; expectedDate?: Date }[];
  externalRef?: string; // the PO number from another tool, when POs are also tracked elsewhere
  expedite?: boolean; // ask the supplier to deliver faster than its usual lead time
  expediteNote?: string;
  userId?: string;
  /** Wait for the Store Incharge (`po.approve`) instead of being approved at once. `userName` is shown to them. */
  needsApproval?: boolean;
  userName?: string;
  /** Why a typed price differs from the supplier's price on file. Needed when one does; admins see it (`notePoPrices`). */
  priceReason?: string;
  /** An order raised in another tool: its items and prices are facts, so they aren't questioned. */
  imported?: boolean;
}

const at4 = (n: unknown) => Math.round(Number(n) * 1e4) / 1e4;

/**
 * A PO may be raised at a price other than the one on file, with a reason. It is kept as revision 0 of the PO's amendments, so an admin
 * sees it and marks it seen like any other; the order isn't held up and the price on file doesn't change. `was` is the price each item
 * had on this PO before: a price that was already explained needs no new reason. Returns true when a new reason was recorded.
 */
export async function notePoPrices(
  tx: Tx, po: { id: string; supplierId: string; lines: { itemId: string; qty: unknown; price: unknown; expectedDate: Date | null }[] },
  was: Map<string, number>, reason: string | undefined, by: { id?: string; name?: string },
): Promise<boolean> {
  const file = new Map((await tx.priceMaster.findMany({ where: { supplierId: po.supplierId, itemId: { in: po.lines.map((l) => l.itemId) } }, include: { item: { select: { code: true } } } })).map((p) => [p.itemId, p]));
  const off = po.lines.filter((l) => { const f = file.get(l.itemId); return f && at4(f.price) !== at4(l.price); });
  const fresh = off.filter((l) => was.get(l.itemId) !== at4(l.price));
  const why = reason?.trim() ?? "", key = { poId_revision: { poId: po.id, revision: 0 } };
  if (!off.length) { await tx.poAmendment.deleteMany({ where: { poId: po.id, revision: 0 } }); return false; }
  if (fresh.length && why.length < 5) {
    throw new DomainError(`The price of ${fresh.map((l) => file.get(l.itemId)!.item.code).join(", ")} isn't the supplier's price on file. Say why, so the admin knows.`, ["priceReason"]);
  }
  const side = (l: (typeof off)[number], price: unknown) => ({ qty: Number(l.qty), price: Number(price), date: l.expectedDate ? l.expectedDate.toISOString().slice(0, 10) : null });
  const changes = off.map((l) => ({ itemId: l.itemId, code: file.get(l.itemId)!.item.code, before: side(l, file.get(l.itemId)!.price), after: side(l, l.price) })) as unknown as Prisma.InputJsonValue;
  if (!fresh.length) { await tx.poAmendment.updateMany({ where: { poId: po.id, revision: 0 }, data: { changes } }); return false; }
  const data = { reason: why, changes, createdById: by.id ?? null, createdBy: by.name ?? null };
  await tx.poAmendment.upsert({ where: key, create: { poId: po.id, revision: 0, ...data }, update: { ...data, createdAt: new Date(), reviewedAt: null, reviewedById: null, reviewedBy: null } });
  return true;
}

/** Creates a PO (approved, or waiting for approval) inside a transaction you already have, so a batch can succeed or fail together. */
export async function createPurchaseOrderIn(tx: Tx, input: CreatePoInput) {
  if (input.lines.length === 0) throw new DomainError("A PO needs at least one line.");
  if (new Set(input.lines.map((l) => l.itemId)).size !== input.lines.length) throw new DomainError("Each item may appear once on a PO.");
  const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
  if (!supplier || !supplier.active) throw new DomainError("Choose an active supplier.");
  const known = await tx.item.count({ where: { id: { in: input.lines.map((l) => l.itemId) } } });
  if (known !== input.lines.length) throw new DomainError("A line uses an item that doesn't exist.");
  const externalRef = input.externalRef?.trim() || null;
  if (externalRef) {
    const dup = await tx.purchaseOrder.findUnique({ where: { supplierId_externalRef: { supplierId: input.supplierId, externalRef } } });
    if (dup) throw new DomainError(`${supplier.name} already has a PO with reference ${externalRef} (${dup.poNumber}).`);
  }

  await applyDuePrices(tx);
  if (!input.imported) await mustSupply(tx, supplier, input.lines.map((l) => l.itemId));
  const poNumber = await nextPoNumber(tx);
  const lines = [];
  for (const l of input.lines) {
    if (!(l.qty > 0)) throw new DomainError("PO line quantity must be positive.");
    if (l.price !== undefined && !(l.price >= 0)) throw new DomainError("Prices can't be negative.");
    const master = await tx.priceMaster.findUnique({
      where: { itemId_supplierId: { itemId: l.itemId, supplierId: input.supplierId } },
    });
    const price = l.price ?? Number(master?.price ?? 0);
    const expectedDate = l.expectedDate ?? new Date(Date.now() + supplier.leadTimeDays * 86_400_000);
    lines.push({ itemId: l.itemId, qty: l.qty, price, expectedDate });
  }
  const po = await tx.purchaseOrder.create({
    data: {
      poNumber, externalRef, supplierId: input.supplierId, segment: input.segment,
      createdById: input.userId, requestedBy: input.userName, status: input.needsApproval ? "PENDING_APPROVAL" : "APPROVED",
      expedite: !!input.expedite, expediteNote: input.expedite ? input.expediteNote?.trim() || null : null,
      lines: { create: lines },
    },
    include: { lines: true },
  });
  if (!input.imported) await notePoPrices(tx, po, new Map(), input.priceReason, { id: input.userId, name: input.userName });
  return po;
}

export async function createPurchaseOrder(input: CreatePoInput, db: Db = defaultDb) {
  return db.$transaction((tx) => createPurchaseOrderIn(tx, input));
}

// ───────── GRN ─────────

export interface CreateGrnInput {
  poId: string;
  vehicleNumber: string;
  invoiceNumber: string;
  coaUrl?: string;
  lines: { poLineId: string; qty: number; supplierLotNo: string; make?: string; bags?: number; expiryDate?: Date }[];
  /** Why more came than the PO still had open. Without it, more than ordered is refused. */
  overReason?: string;
  userId?: string;
}

export async function createGrn(input: CreateGrnInput, db: Db = defaultDb) {
  const po = await db.purchaseOrder.findUniqueOrThrow({
    where: { id: input.poId },
    include: { lines: { include: { item: true } } },
  });
  if (po.status !== "APPROVED" && po.status !== "PARTIAL") {
    throw new DomainError(`PO ${po.poNumber} is ${po.status === "PENDING_APPROVAL" ? "waiting for approval" : po.status} and cannot be received against.`);
  }
  if (input.lines.length === 0) throw new DomainError("Enter at least one received line.");

  const needsCoa =
    po.segment === "AUTOMOTIVE" ||
    input.lines.some((l) => po.lines.find((pl) => pl.id === l.poLineId)?.item.requiresCoa);
  if (needsCoa && !input.coaUrl?.trim()) {
    throw new DomainError("A COA reference is mandatory before GRN for automotive POs / COA-controlled items.");
  }

  const staging = await db.location.findFirst({ where: { type: "STAGING" } });
  if (!staging) throw new DomainError("No staging location configured.");

  const overReason = input.overReason?.trim() || undefined;
  return db.$transaction(async (tx) => {
    const gate = await tx.gateEntry.create({
      data: {
        entryNumber: await nextNumber(tx, "GE", "gateEntry"),
        poId: po.id, vehicleNumber: input.vehicleNumber, invoiceNumber: input.invoiceNumber,
      },
    });
    const grn = await tx.grn.create({
      data: {
        grnNumber: await nextNumber(tx, "GRN", "grn"),
        gateEntryId: gate.id, poId: po.id, coaUrl: input.coaUrl, createdById: input.userId,
      },
    });

    for (const l of input.lines) {
      const poLine = po.lines.find((pl) => pl.id === l.poLineId);
      if (!poLine) throw new DomainError("Line does not belong to this PO.");
      if (!(l.qty > 0)) throw new DomainError("Received quantity must be positive.");
      if (!l.supplierLotNo.trim()) throw new DomainError("Manufacturer lot / heat number is required.");

      const grnLine = await tx.grnLine.create({ data: { grnId: grn.id, poLineId: poLine.id } });
      const expiryDate =
        l.expiryDate ??
        (poLine.item.shelfLifeDays ? new Date(Date.now() + poLine.item.shelfLifeDays * 86_400_000) : undefined);
      const lot = await tx.lot.create({
        data: {
          lotNumber: await nextNumber(tx, "LOT", "lot"),
          itemId: poLine.itemId, grnLineId: grnLine.id,
          supplierLotNo: l.supplierLotNo.trim(), make: l.make?.trim() || null, bags: l.bags, receivedQty: l.qty, expiryDate,
          qcStatus: "PENDING_QC",
        },
      });
      await tx.stockBalance.create({ data: { lotId: lot.id, locationId: staging.id, qty: l.qty } });
      await tx.stockTransaction.create({
        data: {
          type: "GRN_IN", lotId: lot.id, locationId: staging.id, qty: l.qty,
          refType: "GRN", refId: grn.id, userId: input.userId,
        },
      });
      // Checked on the updated line, so two people receiving the same PO at once can't slip past it.
      const now = await tx.purchaseOrderLine.update({
        where: { id: poLine.id }, data: { receivedQty: { increment: l.qty } },
      });
      const over = Math.round((Number(now.receivedQty) - Number(now.qty)) * 1000) / 1000;
      if (over > 0) {
        const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 }), open = Math.max(0, Math.round((l.qty - over) * 1000) / 1000);
        if (!overReason) throw new DomainError(`${poLine.item.code}: ${n(l.qty)} ${poLine.item.uom} entered, but only ${n(open)} is still to come on ${po.poNumber}. Correct the quantity, or say why more came.`, ["overReason", `qty_${poLine.id}`]);
        await tx.stockTransaction.updateMany({ where: { lotId: lot.id, type: "GRN_IN" }, data: { note: `${n(Math.min(over, l.qty))} more than ordered: ${overReason}` } });
      }
    }

    const fresh = await tx.purchaseOrderLine.findMany({ where: { poId: po.id } });
    const allDone = fresh.every((pl) => Number(pl.receivedQty) >= Number(pl.qty));
    await tx.purchaseOrder.update({
      where: { id: po.id }, data: { status: allDone ? "CLOSED" : "PARTIAL" },
    });
    return grn;
  });
}

// ───────── QC ─────────

export interface QcInput {
  lotId: string;
  decision: Extract<QcStatus, "APPROVED" | "REJECTED" | "DEVIATED">;
  mfi?: number; moisturePct?: number; density?: number; tensile?: number;
  remarks?: string; coaUrl?: string;
  putawayLocationCode?: string; // required to move an approved lot out of staging
  /** The quantity counted in staging while inspecting. A difference from the GRN goes for approval and keeps the lot in staging. */
  countedQty?: number;
  /** A rejected lot is scrapped here, in the same step; a return to the supplier is made after, with its debit note (`returnToVendor`). */
  rejectAction?: "RETURN" | "SCRAP";
  /**
   * Of a lot that is approved or accepted on deviation: what failed. It becomes a rejected lot of its own, for the store to send back to the
   * supplier; of material no supplier sent, it is scrapped. Needed when a check that holds the part failed.
   */
  failedQty?: number;
  /** The checks of the item's QC preset, as answered; in place of the four test fields. */
  checks?: CheckAnswer[]; preset?: { id: string; name: string; needsCoa?: boolean } | null;
  userId?: string;
}

export async function recordQc(input: QcInput, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUniqueOrThrow({
      where: { id: input.lotId },
      include: { item: true, grnLine: { include: { grn: { include: { po: true } } } }, balances: { include: { location: true } } },
    });
    if (lot.qcStatus !== "PENDING_QC") throw new DomainError(`Lot ${lot.lotNumber} is already ${lot.qcStatus}.`);
    if (!lot.grnLineId && !lot.returnSource && lot.item.category === "FG") throw new DomainError(`Lot ${lot.lotNumber} was moulded here. Check it under First QC.`);
    if (input.rejectAction && (input.remarks?.trim().length ?? 0) < 3) throw new DomainError("Say why the lot is rejected.", ["remarks"]);
    if (input.decision === "DEVIATED" && !input.remarks?.trim()) {
      throw new DomainError("A deviation needs remarks.");
    }
    // QA verifies the certificate (IATF): an automotive or COA-controlled lot is only released with one, from the GRN or attached here.
    // A certificate attached to a decision that was taken back (Edit QC) still holds.
    const coaUrl = input.coaUrl?.trim()
      || (await tx.qcInspection.findFirst({ where: { lotId: lot.id, reopenedAt: { not: null }, coaUrl: { not: null } }, orderBy: { inspectedAt: "desc" } }))?.coaUrl || undefined;
    const grn = lot.grnLine?.grn;
    if (input.decision !== "REJECTED" && (grn?.po.segment === "AUTOMOTIVE" || lot.item.requiresCoa || input.preset?.needsCoa) && !grn?.coaUrl && !coaUrl) {
      throw new DomainError(`Lot ${lot.lotNumber} needs the supplier's COA before it can be released. Attach it, or reject the lot.`, ["coaFile", "coaUrl"]);
    }

    const stops = holding(input.checks ?? []);
    if (input.decision === "APPROVED" && stops.length) throw new DomainError(`${stops.map((c) => c.label).join(", ")} failed, and that holds the whole lot. Accept it on deviation with the reason, or reject it.`);
    const rejected = input.decision === "REJECTED", partHeld = holdingParts(input.checks ?? []), failed = rejected ? 0 : r3(input.failedQty ?? 0);
    const here = lot.balances.filter((b) => Number(b.qty) > 0).sort((a, b) => Number(b.qty) - Number(a.qty)), held = r3(here.reduce((a, b) => a + Number(b.qty), 0)), ofLot = `${held.toLocaleString("en-IN")} ${lot.item.uom}`;
    if (!Number.isFinite(failed) || failed < 0) throw new DomainError("Enter the quantity that failed.", ["failedQty"]);
    if (!rejected && partHeld.length && failed === 0) throw new DomainError(`${partHeld.map((c) => c.label).join(", ")} failed. Enter how much of the ${ofLot} failed.`, ["failedQty"]);
    if (failed > 0 && failed >= held) throw new DomainError(failed > held ? `Only ${ofLot} came in this lot.` : "All of it failed, so reject the lot instead.", ["failedQty"]);
    if (failed > 0 && !Number.isInteger(failed) && lot.item.uom === "NOS") throw new DomainError("Enter whole numbers of parts.", ["failedQty"]);
    if (failed > 0 && (input.countedQty !== undefined || input.putawayLocationCode)) throw new DomainError("Send back what failed first, then count and store the rest.");

    if (input.countedQty !== undefined && (!Number.isFinite(input.countedQty) || input.countedQty < 0)) throw new DomainError("The counted quantity can't be negative.");
    if (input.rejectAction && input.decision !== "REJECTED") throw new DomainError("Only a rejected lot is returned or scrapped.");
    if (input.rejectAction === "RETURN" && !lot.grnLine) throw new DomainError(`Lot ${lot.lotNumber} wasn't received against a PO, so there is no supplier to return it to. Scrap it instead.`, ["rejectAction"]);
    const reportNumber = await nextNumber(tx, "QR", "qcInspection");
    // What failed: the words on the debit note when QA wrote none are the checks themselves.
    const why = input.remarks?.trim() || (input.checks ?? []).filter((c) => !c.ok).map((c) => `${c.label}${c.value ? ` ${c.value}` : ""}`).join(", ") || undefined;
    const apart = failed > 0 && lot.grnLineId ? await tx.lot.create({ data: {
      lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: lot.itemId, grnLineId: lot.grnLineId, parentLotId: lot.id, supplierLotNo: lot.supplierLotNo, make: lot.make,
      receivedQty: failed, receivedAt: lot.receivedAt, expiryDate: lot.expiryDate, qcStatus: "REJECTED",
    } }) : null;
    let left = failed;
    for (const b of here) {
      const take = r3(Math.min(left, Number(b.qty)));
      if (take <= 0) break;
      const took = await tx.stockBalance.updateMany({ where: { id: b.id, qty: { gte: take } }, data: { qty: { decrement: take } } });
      if (took.count !== 1) throw new DomainError("This lot has just moved. Refresh the page.");
      const row = { locationId: b.locationId, refType: "QC", refId: reportNumber, userId: input.userId };
      if (apart) {
        await tx.stockBalance.create({ data: { lotId: apart.id, locationId: b.locationId, qty: take } });
        await tx.stockTransaction.createMany({ data: [
          { ...row, type: "TRANSFER", lotId: lot.id, qty: -take, note: `Failed IQC, kept apart as ${apart.lotNumber}` }, { ...row, type: "TRANSFER", lotId: apart.id, qty: take, note: `Failed IQC, from ${lot.lotNumber}` },
        ] });
      } else await tx.stockTransaction.create({ data: { ...row, type: "SCRAP", lotId: lot.id, qty: -take, note: why ?? "Failed inward QC" } });
      left = r3(left - take);
    }
    // Its own record carries the reason to the debit note. It has no number: the decision is the one report below.
    if (apart) await tx.qcInspection.create({ data: {
      lotId: apart.id, decision: "REJECTED", stage: "IQC", passQty: 0, failQty: failed, rejectAction: "RETURN", remarks: why, coaUrl, inspectedById: input.userId,
      checks: input.checks?.map((c) => ({ ...c })), presetId: input.preset?.id, presetName: input.preset?.name,
    } });
    await tx.qcInspection.create({
      data: {
        lotId: lot.id, decision: input.decision, mfi: input.mfi, moisturePct: input.moisturePct,
        density: input.density, tensile: input.tensile, remarks: failed > 0 ? why : input.remarks, coaUrl, rejectLotId: apart?.id,
        countedQty: input.countedQty, inspectedById: input.userId,
        stage: "IQC", reportNumber, passQty: rejected ? 0 : r3(held - failed), failQty: rejected ? held : failed, rejectAction: failed > 0 ? (apart ? "RETURN" : "SCRAP") : input.rejectAction,
        checks: input.checks?.map((c) => ({ ...c })), presetId: input.preset?.id, presetName: input.preset?.name,
      },
    });
    await tx.lot.update({ where: { id: lot.id }, data: { qcStatus: input.decision } });
    if (input.rejectAction === "SCRAP") {
      for (const b of lot.balances.filter((x) => Number(x.qty) > 0)) {
        await tx.stockBalance.update({ where: { id: b.id }, data: { qty: 0 } });
        await tx.stockTransaction.create({ data: { type: "SCRAP", lotId: lot.id, locationId: b.locationId, qty: -Number(b.qty), refType: "QC", refId: reportNumber, note: input.remarks?.trim() || "Failed inward QC", userId: input.userId } });
      }
    }

    // The count and the inspection are one visit to the pallet. A difference from the GRN is a stock adjustment, so it goes to the
    // same approver as any other count; until it is decided the lot stays in staging, so nothing is stored on a quantity nobody agreed.
    const inStaging = lot.balances.filter((x) => x.location.type === "STAGING" && Number(x.qty) > 0);
    const system = inStaging.reduce((a, b) => a + Number(b.qty), 0);
    const differs = input.countedQty !== undefined && inStaging.length > 0 && Math.abs(input.countedQty - system) > 1e-9;
    if (differs) {
      await tx.stockCount.create({
        data: {
          countNumber: await nextNumber(tx, "SC", "stockCount"), locationId: inStaging[0].locationId, status: "SUBMITTED",
          countedById: input.userId, submittedAt: new Date(),
          lines: { create: [{ lotId: lot.id, systemQty: system, countedQty: input.countedQty! }] },
        },
      });
    }

    if (input.decision !== "REJECTED" && input.putawayLocationCode && !differs) {
      const dest = await tx.location.findFirst({ where: { code: input.putawayLocationCode, active: true } });
      if (!dest) throw new DomainError(`Unknown bin ${input.putawayLocationCode}.`);
      if (dest.type !== "STORAGE") throw new DomainError("Put-away bin must be a storage location.");
      for (const b of lot.balances.filter((x) => x.location.type === "STAGING" && Number(x.qty) > 0)) {
        await moveWithin(tx, lot.id, b.locationId, dest.id, Number(b.qty), {
          type: "QC_RELEASE", userId: input.userId, refType: "QC",
        });
      }
    }
    const done = await tx.lot.findUniqueOrThrow({ where: { id: lot.id } });
    return Object.assign(done, { reportNumber, failed, sentBack: apart?.lotNumber ?? null, countDifference: differs ? Math.round((input.countedQty! - system) * 1000) / 1000 : null });
  });
}

// ───────── Stock movement ─────────

export async function moveWithin(
  tx: Tx, lotId: string, fromId: string, toId: string, qty: number,
  meta: { type: "TRANSFER" | "QC_RELEASE"; userId?: string; refType: string; clientUuid?: string },
) {
  const from = await tx.stockBalance.findUnique({ where: { lotId_locationId: { lotId, locationId: fromId } } });
  if (!from || Number(from.qty) < qty) throw new DomainError("Insufficient stock in the source bin.");
  // Leaving assembly, the parts not finished yet go first.
  await tx.stockBalance.update({ where: { id: from.id }, data: { qty: { decrement: qty }, ...(Number(from.assembledQty) > 0 && { assembledQty: Math.min(Number(from.assembledQty), Number(from.qty) - qty) }) } });
  await tx.stockBalance.upsert({
    where: { lotId_locationId: { lotId, locationId: toId } },
    update: { qty: { increment: qty } },
    create: { lotId, locationId: toId, qty },
  });
  await tx.stockTransaction.create({
    data: { type: meta.type, lotId, locationId: fromId, qty: -qty, refType: meta.refType, userId: meta.userId, clientUuid: meta.clientUuid ? `${meta.clientUuid}:out` : undefined },
  });
  await tx.stockTransaction.create({
    data: { type: meta.type, lotId, locationId: toId, qty, refType: meta.refType, userId: meta.userId, clientUuid: meta.clientUuid ? `${meta.clientUuid}:in` : undefined },
  });
}

export interface TransferInput {
  lotNumber: string; fromCode: string; toCode: string; qty: number;
  clientUuid?: string; userId?: string;
}

// Idempotent on clientUuid so an offline-queued scan can be replayed safely.
export async function transferStock(input: TransferInput, db: Db = defaultDb) {
  return db.$transaction((tx) => transferIn(tx, input));
}

/** One move inside the caller's transaction (transferStock, and transferMany for the bulk move board). */
export async function transferIn(tx: Tx, input: TransferInput) {
    if (!(input.qty > 0)) throw new DomainError("Quantity must be positive.");
    if (input.fromCode === input.toCode) throw new DomainError("Source and destination bins are the same.");
    if (input.clientUuid) {
      const seen = await tx.stockTransaction.findUnique({ where: { clientUuid: `${input.clientUuid}:out` } });
      if (seen) return { replayed: true as const };
    }
    const lot = await tx.lot.findUnique({ where: { lotNumber: input.lotNumber } });
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    if (lot.qcStatus === "PENDING_QC" || lot.qcStatus === "REJECTED") {
      throw new DomainError(`Lot ${lot.lotNumber} is ${lot.qcStatus}; it cannot be moved into storage.`);
    }
    const [from, to] = await Promise.all([
      tx.location.findFirst({ where: { code: input.fromCode, active: true } }),
      tx.location.findFirst({ where: { code: input.toCode, active: true } }),
    ]);
    if (!from) throw new DomainError(`Unknown bin ${input.fromCode}.`);
    if (!to) throw new DomainError(`Unknown bin ${input.toCode}.`);

    // Parts go to assembly and come back checked through services/assembly.ts; a plain move may only undo a wrong send.
    if (to.type === "ASSEMBLY" || (from.type === "ASSEMBLY" && storeOfLocation(to) !== "WIP")) throw new DomainError("Parts at assembly are moved by the check after assembly, in Quality.");
    if (storeOfLocation(to) === "FG" && storeOfLocation(from) !== "FG") { const why = await whyNotFg(lot, tx); if (why) throw new DomainError(why); }

    // Parts already inside labelled boxes are reserved for dispatch and must stay put.
    const boxed = (await tx.fgBox.aggregate({
      _sum: { qty: true }, where: { lotId: lot.id, locationId: from.id, status: "IN_STOCK" },
    }))._sum.qty ?? 0;
    if (boxed > 0) {
      const bal = await tx.stockBalance.findUnique({ where: { lotId_locationId: { lotId: lot.id, locationId: from.id } } });
      const free = Number(bal?.qty ?? 0) - boxed;
      if (input.qty > free) {
        throw new DomainError(`${boxed} parts of ${lot.lotNumber} in ${from.code} are already in labelled boxes; only ${Math.max(free, 0)} can be moved.`);
      }
    }
    await moveWithin(tx, lot.id, from.id, to.id, input.qty, {
      type: "TRANSFER", userId: input.userId, refType: "TRANSFER", clientUuid: input.clientUuid,
    });
    return { replayed: false as const };
}

export interface BulkMove { lotNumber: string; fromCode: string; toCode: string; qty: number }

/**
 * The Stores bulk move board: several lots, from several bins, to several bins, all or nothing. Each move is checked as a single
 * move would be (QC status, labelled boxes, assembly), and a lot can't leave a bin with more than it holds, counting the moves
 * before it (moveWithin refuses more than the bin holds at that point).
 */
export async function transferMany(moves: BulkMove[], userId?: string, db: Db = defaultDb) {
  if (moves.length === 0) throw new DomainError("Drag a lot onto a bin on the right before confirming.");
  return db.$transaction(async (tx) => {
    for (const m of moves) {
      try {
        await transferIn(tx, { ...m, userId });
      } catch (e) {
        if (e instanceof DomainError) throw new DomainError(`${m.lotNumber} ${m.fromCode} → ${m.toCode}: ${e.message} Nothing was moved.`);
        throw e;
      }
    }
    return { moved: moves.length };
  }, { timeout: 30_000 });
}

// ───────── Material requests & issue ─────────

export async function createMaterialRequest(
  input: { machineId?: string; lines: { itemId: string; qty: number }[]; userId?: string },
  db: Db = defaultDb,
) {
  if (input.lines.length === 0) throw new DomainError("A request needs at least one line.");
  if (input.lines.some((l) => !(l.qty > 0))) throw new DomainError("Quantities must be positive.");
  return db.$transaction(async (tx) =>
    tx.materialRequest.create({
      data: {
        requestNumber: await nextNumber(tx, "MR", "materialRequest"),
        machineId: input.machineId, requestedById: input.userId,
        lines: { create: input.lines },
      },
    }),
  );
}

// Usable, pickable lots for an item: approved/deviated, in storage bins (not staging).
export async function pickableLots(itemId: string, db: Db | Tx = defaultDb): Promise<(PickableLot & { locations: { code: string; qty: number }[] })[]> {
  const lots = await db.lot.findMany({
    where: { itemId, qcStatus: { in: ["APPROVED", "DEVIATED"] } },
    include: { balances: { include: { location: true } } },
  });
  return lots
    .map((l) => {
      const locations = l.balances
        .filter((b) => b.location.type === "STORAGE" && Number(b.qty) > 0)
        .map((b) => ({ code: b.location.code, qty: Number(b.qty) }));
      return {
        lotId: l.id, lotNumber: l.lotNumber, receivedAt: l.receivedAt, expiryDate: l.expiryDate,
        available: locations.reduce((s, x) => s + x.qty, 0), locations,
      };
    })
    .filter((l) => l.available > 0);
}

export async function suggestIssue(itemId: string, qty: number, db: Db = defaultDb) {
  return suggestPicks(await pickableLots(itemId, db), qty);
}

export interface IssueInput {
  requestLineId: string;
  lotNumber: string;
  locationCode: string;
  qty: number;
  fifoOverrideReason?: string;
  /** Why this goes off the BOM: more than the request (beyond whole packs). Logged on the slip. */
  varianceReason?: string;
  /** The bag the store scanned or typed before it left: printed on the slip, and how a bag coming back is known. */
  bagTag?: string;
  clientUuid?: string;
  userId?: string;
  slipNumber?: string; // lines issued together share one slip; left out, the issue gets a slip of its own
}

// ───────── Regrind in the blend ─────────

export interface RegrindRule { bomFor: string; regrindItemIds: string[]; share: number; regrindPct: number }

/**
 * Whether a resin line of a material request may take regrind, and how much: the BOM of the job its machine runs (machine plan) must allow
 * that regrind as an alternate of this resin. `share` is the regrind allowed over the resin's own % (up to 20 of a 100% resin = 0.2).
 */
export async function regrindRule(tx: Tx | Db, requestLineId: string): Promise<RegrindRule | null> {
  const line = await tx.materialRequestLine.findUnique({ where: { id: requestLineId }, select: { itemId: true, request: { select: { machineId: true, createdAt: true, planSlotId: true } } } });
  if (!line || (!line.request.machineId && !line.request.planSlotId)) return null;
  // A request made from the machine plan names its job. Otherwise: runs on that machine from when the slip was raised until now (machine plan), the latest first: that is what the material goes into.
  const now = new Date();
  const slots = await tx.planSlot.findMany({
    where: line.request.planSlotId ? { id: line.request.planSlotId, fgItemId: { not: null } }
      : { machineId: line.request.machineId!, kind: "JOB", fgItemId: { not: null }, startAt: { lte: now }, endAt: { gt: line.request.createdAt } },
    orderBy: { startAt: "desc" }, select: { fgItemId: true },
  });
  for (const slot of slots) {
    const bom = await tx.bom.findUnique({ where: { fgItemId: slot.fgItemId! }, include: { fgItem: { select: { code: true } }, lines: true, alternates: { where: { kind: "REGRIND", forItemId: line.itemId } } } });
    const resin = bom?.lines.find((l) => l.kind === "RESIN" && l.itemId === line.itemId);
    const regrind = bom?.alternates.filter((a) => a.itemId) ?? [];
    if (!bom || !resin || regrind.length === 0) continue;
    // The resin line's % includes what regrind may replace, so the share is the regrind allowed over the resin's own %.
    const regPct = regrind.reduce((a, x) => a + Number(x.maxPct ?? 0), 0);
    const resinPct = Number(resin.pct ?? 0);
    if (!(regPct > 0) || !(resinPct > 0)) continue;
    return { bomFor: bom.fgItem.code, regrindItemIds: regrind.map((x) => x.itemId!), share: Math.min(regPct / resinPct, 1), regrindPct: regPct };
  }
  return null;
}

export interface GradeRule { bomFor: string; share: number; itemIds: string[]; supplierIds: string[] }
/**
 * The most approved grades may take of a request line's material, when the BOM of the job it is for sets one (`BomAlternate.maxPct`, % of
 * that material): grades that are items of their own (`itemIds`), and the material itself from a grade's supplier (`supplierIds`).
 */
export async function gradeRule(tx: Tx | Db, forItemId: string, fgItemId: string | null): Promise<GradeRule | null> {
  const bom = fgItemId ? await tx.bom.findUnique({ where: { fgItemId }, select: { fgItem: { select: { code: true } }, alternates: { where: { kind: "GRADE", forItemId }, select: { kind: true, forItemId: true, maxPct: true, grade: { select: { itemId: true, supplierId: true } } } } } }) : null;
  const pct = bom ? gradeLimit(bom.alternates.map((a) => ({ ...a, maxPct: a.maxPct === null ? null : Number(a.maxPct) })), forItemId) : null;
  if (!bom || pct === null || pct >= 100) return null;
  const grades = bom.alternates.flatMap((a) => a.grade ?? []);
  return { bomFor: bom.fgItem.code, share: pct / 100, itemIds: grades.flatMap((g) => g.itemId ?? []), supplierIds: grades.filter((g) => !g.itemId).map((g) => g.supplierId) };
}

/** Refuses what would take the approved grades on a line over the share its BOM allows, what went out on it before counted in. */
async function checkGradeShare(tx: Tx, line: { id: string; itemId: string; code: string; uom: string; request: { fgItemId: string | null; planSlotId: string | null } }, picks: { lotNumber: string; qty: number }[]) {
  const rule = await gradeRule(tx, line.itemId, await jobPart(tx, line.request));
  if (!rule) return;
  const lotSelect = { lotNumber: true, itemId: true, grnLine: { select: { grn: { select: { po: { select: { supplierId: true } } } } } } } as const;
  const [now, before] = await Promise.all([
    tx.lot.findMany({ where: { lotNumber: { in: picks.map((p) => p.lotNumber) } }, select: lotSelect }), tx.issueLine.findMany({ where: { requestLineId: line.id }, select: { qty: true, lot: { select: lotSelect } } }),
  ]);
  const isGrade = (l: (typeof now)[number] | undefined) => !!l && (l.itemId === line.itemId ? rule.supplierIds.includes(l.grnLine?.grn.po.supplierId ?? "") : rule.itemIds.includes(l.itemId));
  const lots = new Map(now.map((l) => [l.lotNumber, l])), sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
  const mine = sum(picks.filter((p) => isGrade(lots.get(p.lotNumber))).map((p) => p.qty));
  if (mine <= 0) return;
  const had = sum(before.filter((i) => isGrade(i.lot)).map((i) => Number(i.qty))), total = sum(before.map((i) => Number(i.qty))) + sum(picks.map((p) => p.qty)), allowed = rule.share * total;
  if (had + mine > allowed + 1e-9) {
    throw new DomainError(`${line.code}: stand-ins would be ${Math.round(((had + mine) / total) * 100)}% of it; the ${rule.bomFor} BOM allows ${fmt(rule.share * 100)}% (${fmt(Math.max(0, allowed - had))} ${line.uom} on this slip).`, [`line_${line.id}`]);
  }
}

/** The part a material request's job makes: named on the request, else its planned job's part (null for a request with no job). */
export async function jobPart(tx: Tx | Db, request: { fgItemId: string | null; planSlotId: string | null }): Promise<string | null> {
  if (request.fgItemId) return request.fgItemId;
  if (!request.planSlotId) return null;
  return (await tx.planSlot.findUnique({ where: { id: request.planSlotId }, select: { fgItemId: true } }))?.fgItemId ?? null;
}

/** The next issue slip number: IS-YYMMDD-NNN, the day and a running number within it. */
export async function nextSlipNumber(tx: Pick<Tx, "issueLine">, now = new Date()): Promise<string> {
  const prefix = `IS-${now.toISOString().slice(2, 10).replace(/-/g, "")}-`;
  const today = await tx.issueLine.findMany({ where: { slipNumber: { startsWith: prefix } }, select: { slipNumber: true }, distinct: ["slipNumber"] });
  const max = today.reduce((m, l) => Math.max(m, Number(l.slipNumber!.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

/** How much may go out against what is still requested: up to whole packs (25 kg sacks), the extra comes back to stores. */
export function issueCap(remaining: number, packSize: number | null | undefined): number {
  if (!packSize || packSize <= 0 || remaining <= 0) return remaining;
  return Math.ceil(remaining / packSize - 1e-9) * packSize;
}

export async function issueStock(input: IssueInput, db: Db = defaultDb) {
  if (!(input.qty > 0)) throw new DomainError("Quantity must be positive.");
  return db.$transaction(async (tx) => issueStockIn(tx, input));
}

/**
 * Issues an MR slip on one issue slip, all or nothing. A line may take several lots (oldest first, alternates, regrind). Per line:
 * the total may go up to whole packs over the request, and beyond that only with a variance reason; regrind on a resin line stays
 * within the BOM's share of the blend.
 */
export async function issueOnSlip(lines: Omit<IssueInput, "slipNumber" | "clientUuid">[], db: Db = defaultDb) {
  if (lines.length === 0) throw new DomainError("Enter at least one line to issue.");
  if (lines.some((l) => !(l.qty > 0))) throw new DomainError("Quantities must be positive.", ["qty"]);
  return db.$transaction(async (tx) => {
    const slipNumber = await nextSlipNumber(tx);
    const lotOf = new Map((await tx.lot.findMany({ where: { lotNumber: { in: lines.map((l) => l.lotNumber) } }, include: { item: { select: { category: true } } } })).map((l) => [l.lotNumber, l]));
    const byLine = new Map<string, typeof lines>();
    for (const l of lines) byLine.set(l.requestLineId, [...(byLine.get(l.requestLineId) ?? []), l]);

    for (const [lineId, picks] of byLine) {
      const line = await tx.materialRequestLine.findUniqueOrThrow({
        where: { id: lineId }, include: { item: { select: { code: true, packSize: true, uom: true, category: true } }, request: { select: { fgItemId: true, planSlotId: true } }, issues: { include: { lot: { include: { item: { select: { category: true } } } } } } },
      });
      const total = picks.reduce((a, p) => a + p.qty, 0);
      const remaining = Number(line.qty) - Number(line.issuedQty);
      const packSize = line.item.packSize === null ? null : Number(line.item.packSize);
      const cap = issueCap(remaining, packSize);
      const reason = picks.map((p) => p.varianceReason?.trim()).find(Boolean);
      if (total > cap + 1e-9 && !reason) {
        throw new DomainError(`${line.item.code}: ${fmt(total)} ${line.item.uom} is more than the request (${fmt(remaining)} left${cap > remaining ? `, ${fmt(cap)} in whole packs` : ""}). Give a reason to issue off the BOM.`, [`variance_${lineId}`]);
      }
      // Regrind asked for on its own line goes only into a job whose BOM allows it.
      if (line.item.category === "REGRIND") {
        const fgItemId = await jobPart(tx, line.request);
        if (fgItemId) {
          const bom = await tx.bom.findUnique({ where: { fgItemId }, select: { fgItem: { select: { code: true } }, alternates: { where: { kind: "REGRIND", itemId: line.itemId }, select: { id: true } } } });
          if (!bom || bom.alternates.length === 0) throw new DomainError(`${line.item.code}: the ${bom?.fgItem.code ?? "job's"} BOM doesn't take this regrind, so it can't be issued for this job.`, [`line_${lineId}`]);
        }
      }
      const isRegrind = (p: (typeof picks)[number]) => lotOf.get(p.lotNumber)?.item.category === "REGRIND" && lotOf.get(p.lotNumber)?.itemId !== line.itemId;
      const slipReg = picks.filter(isRegrind).reduce((a, p) => a + p.qty, 0);
      if (slipReg > 0) {
        const rule = await regrindRule(tx, lineId);
        const priorTotal = line.issues.reduce((a, i) => a + Number(i.qty), 0);
        const priorReg = line.issues.filter((i) => i.lot.itemId !== line.itemId && i.lot.item.category === "REGRIND").reduce((a, i) => a + Number(i.qty), 0);
        const allowed = rule ? rule.share * (priorTotal + total) : 0;
        if (rule && priorReg + slipReg > allowed + 1e-9) {
          throw new DomainError(`${line.item.code}: regrind would be ${Math.round(((priorReg + slipReg) / (priorTotal + total)) * 100)}% of the blend; the ${rule.bomFor} BOM allows ${Math.round(rule.share * 100)}% (${fmt(allowed - priorReg)} ${line.item.uom} on this slip).`, [`line_${lineId}`]);
        }
      }
      await checkGradeShare(tx, { id: lineId, itemId: line.itemId, code: line.item.code, uom: line.item.uom, request: line.request }, picks);
      // Oldest first, regrind last, so each lot meets FIFO against what is left when its turn comes.
      const ordered = [...picks].sort((a, b) => Number(isRegrind(a)) - Number(isRegrind(b))
        || (lotOf.get(a.lotNumber)?.receivedAt.getTime() ?? 0) - (lotOf.get(b.lotNumber)?.receivedAt.getTime() ?? 0) || a.lotNumber.localeCompare(b.lotNumber));
      for (const p of ordered) await issueStockIn(tx, { ...p, slipNumber, varianceReason: reason }, { lineChecked: true });
    }
    return { slipNumber };
  });
}

const fmt = (x: number) => (Math.round(x * 1000) / 1000).toLocaleString("en-IN");

async function issueStockIn(tx: Tx, input: IssueInput, opts: { lineChecked?: boolean } = {}) {
  if (!(input.qty > 0)) throw new DomainError("Quantity must be positive.");
  if (input.clientUuid) {
    const seen = await tx.issueLine.findUnique({ where: { clientUuid: input.clientUuid } });
    if (seen) return { replayed: true as const };
  }
  const line = await tx.materialRequestLine.findUniqueOrThrow({ where: { id: input.requestLineId }, include: { item: { select: { code: true, packSize: true, uom: true } }, request: { select: { status: true, requestNumber: true, fgItemId: true, planSlotId: true } } } });
  if (line.request.status === "CANCELLED") throw new DomainError(`${line.request.requestNumber} was cancelled. Refresh the page.`);
  const lot = await tx.lot.findUnique({ where: { lotNumber: input.lotNumber }, include: { item: { select: { code: true, category: true } } } });
  if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
  // Regrind may stand in for part of a resin when the BOM the machine runs blends them (the share is checked per slip).
  const regrind = lot.itemId !== line.itemId && lot.item.category === "REGRIND";
  // An alternate grade picked from Materials is an item of its own: it may go out on its default material's line once QA approved it,
  // and for a job only when the job's BOM lists it.
  const altGrade = lot.itemId !== line.itemId && !regrind
    ? await tx.equivalentGrade.findMany({ where: { itemId: lot.itemId, group: { itemId: line.itemId } }, select: { id: true, gradeName: true, status: true } })
      .then((gs) => gs.find((g) => g.status === "APPROVED") ?? gs[0] ?? null)
    : null;
  if (altGrade) {
    if (altGrade.status !== "APPROVED") throw new DomainError(`${lot.item.code} is grade ${altGrade.gradeName}, which QA hasn't approved for this material. Issue an approved grade.`);
    const fgItemId = await jobPart(tx, line.request);
    if (fgItemId) {
      const bom = await tx.bom.findUnique({ where: { fgItemId }, select: { fgItem: { select: { code: true } }, alternates: { where: { kind: "GRADE", gradeId: altGrade.id }, select: { id: true } } } });
      if (bom && bom.alternates.length === 0) throw new DomainError(`${lot.item.code} is grade ${altGrade.gradeName}, which the ${bom.fgItem.code} BOM doesn't allow. Issue the BOM's own material or a grade it lists.`);
    }
  }
  if (lot.itemId !== line.itemId && !altGrade) {
    const rule = regrind ? await regrindRule(tx, line.id) : null;
    if (!regrind) throw new DomainError("Scanned lot is a different item than requested.");
    if (!rule || !rule.regrindItemIds.includes(lot.itemId)) {
      throw new DomainError(`${lot.item.code} can't go on this line: the job on this machine today has no BOM that blends it with this resin.`);
    }
    if (!opts.lineChecked) throw new DomainError("Issue regrind together with the resin on the MR slip, so its share of the blend can be checked.");
  }
  if (lot.qcStatus !== "APPROVED" && lot.qcStatus !== "DEVIATED") {
    throw new DomainError(`Lot ${lot.lotNumber} is ${lot.qcStatus} and cannot be issued.`);
  }
  const remaining = Number(line.qty) - Number(line.issuedQty);
  // Sacks aren't opened at the store: up to whole packs may go out, and what the machine doesn't use comes back as a return.
  const packSize = line.item.packSize === null ? null : Number(line.item.packSize);
  const cap = issueCap(remaining, packSize);
  if (!opts.lineChecked && input.qty > cap + 1e-9 && !input.varianceReason?.trim()) {
    throw new DomainError(cap > remaining
      ? `Only ${remaining} ${line.item.uom} left on this request line; up to ${cap} (whole packs of ${packSize}) may go out.`
      : `Only ${remaining} left to issue on this request line.`, ["qty"]);
  }

  // An alternate grade goes out only once QA has approved it: a lot from a supplier whose grade for this item is pending or rejected stays.
  const supplierId = lot.grnLineId
    ? (await tx.grnLine.findUnique({ where: { id: lot.grnLineId }, select: { grn: { select: { po: { select: { supplierId: true } } } } } }))?.grn.po.supplierId
    : undefined;
  if (supplierId && !regrind && !altGrade) {
    const grades = await tx.equivalentGrade.findMany({ where: { supplierId, itemId: null, group: { itemId: line.itemId } }, select: { id: true, gradeName: true, status: true } });
    if (grades.length > 0 && !grades.some((g) => g.status === "APPROVED")) {
      throw new DomainError(`Lot ${lot.lotNumber} is grade ${grades[0].gradeName}, which QA hasn't approved for this material. Issue an approved grade.`);
    }
    // For a job, the grade must also be one its BOM allows.
    const approved = grades.filter((g) => g.status === "APPROVED");
    const fgItemId = approved.length ? await jobPart(tx, line.request) : null;
    if (fgItemId) {
      const bom = await tx.bom.findUnique({ where: { fgItemId }, select: { fgItem: { select: { code: true } }, alternates: { where: { kind: "GRADE", gradeId: { in: approved.map((g) => g.id) } }, select: { id: true } } } });
      if (bom && bom.alternates.length === 0) throw new DomainError(`Lot ${lot.lotNumber} is grade ${approved[0].gradeName}, which the ${bom.fgItem.code} BOM doesn't allow. Issue the BOM's own material or a grade it lists.`);
    }
  }

  if (!opts.lineChecked) await checkGradeShare(tx, { id: line.id, itemId: line.itemId, code: line.item.code, uom: line.item.uom, request: line.request }, [input]);

  const lots = await pickableLots(lot.itemId, tx);
  const fifo = checkFifo(lots, lot.id);
  if (!fifo.ok && !input.fifoOverrideReason?.trim()) {
    throw new DomainError(`FIFO/FEFO: lot ${fifo.shouldPick.lotNumber} must be issued first (or give an override reason).`, ["override"]);
  }

  const bin = await tx.location.findUnique({ where: { code: input.locationCode } });
  if (!bin) throw new DomainError(`Unknown bin ${input.locationCode}.`);
  const bal = await tx.stockBalance.findUnique({ where: { lotId_locationId: { lotId: lot.id, locationId: bin.id } } });
  if (!bal || Number(bal.qty) < input.qty) throw new DomainError("Insufficient stock of that lot in that bin.");

  await tx.stockBalance.update({ where: { id: bal.id }, data: { qty: { decrement: input.qty } } });
  await tx.stockTransaction.create({
    data: {
      type: "ISSUE", lotId: lot.id, locationId: bin.id, qty: -input.qty,
      refType: "ISSUE", refId: line.id, userId: input.userId,
    },
  });
  await tx.issueLine.create({
    data: {
      requestLineId: line.id, lotId: lot.id, qty: input.qty,
      fifoOverrideReason: fifo.ok ? undefined : input.fifoOverrideReason,
      varianceReason: input.varianceReason?.trim() || undefined, bagTag: input.bagTag?.trim().slice(0, 200) || undefined,
      clientUuid: input.clientUuid, issuedById: input.userId,
      slipNumber: input.slipNumber ?? await nextSlipNumber(tx),
    },
  });
  // The request is met by what was asked for; anything over it (a whole sack) is out on the slip and expected back.
  await tx.materialRequestLine.update({ where: { id: line.id }, data: { issuedQty: { increment: Math.min(input.qty, Math.max(remaining, 0)) } } });

  const lines = await tx.materialRequestLine.findMany({ where: { requestId: line.requestId } });
  const done = lines.every((l) => Number(l.issuedQty) >= Number(l.qty));
  const any = lines.some((l) => Number(l.issuedQty) > 0);
  await tx.materialRequest.update({
    where: { id: line.requestId }, data: { status: done ? "ISSUED" : any ? "PARTIAL" : "OPEN" },
  });
  return { replayed: false as const };
}

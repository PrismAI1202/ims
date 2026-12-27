import type { Lot, Prisma, PrismaClient } from "@prisma/client";
import { round } from "./bom-math";
import { DomainError, nextNumber } from "./inventory";
import { findRegrindItemId } from "./production";

type Tx = Prisma.TransactionClient;

// What happens to moulded parts that fail a check after moulding, after assembly or before dispatch: they leave stock as SCRAP, and
// when they are reground their weight comes back as a regrind lot in staging, where the store weighs, labels and bins it like any
// other return. Parts with inserts (bought-out parts in the BOM) can't be reground.

export type PartsReject = "SCRAP" | "REGRIND";
export type RejectStage = "FIRST_QC" | "FINAL_QC" | "PDI";

/** The booking a moulded lot came from: the one that made it, or the run its number carries (packs and parts split after assembly). */
export async function bookingOfLot(tx: Tx | PrismaClient, lot: Pick<Lot, "id" | "supplierLotNo">) {
  return tx.productionBooking.findFirst({
    where: { OR: [{ fgLotId: lot.id }, { bookingNumber: lot.supplierLotNo }] },
    include: { bom: { include: { lines: { include: { item: true } }, alternates: true } } },
  });
}

/** Whether the parts of a lot can be reground, and why not. */
export async function canRegrind(tx: Tx | PrismaClient, lot: Pick<Lot, "id" | "supplierLotNo">): Promise<{ ok: boolean; why?: string }> {
  const booking = await bookingOfLot(tx, lot);
  if (!booking) return { ok: false, why: "No production booking was found for this lot, so its part weight isn't known." };
  if (booking.bom.lines.some((l) => l.kind === "BOP")) return { ok: false, why: "These parts contain inserts, so they can't be reground." };
  if (!(await findRegrindItemId(tx as PrismaClient, booking.bom.lines, booking.bom.alternates))) return { ok: false, why: "There is no regrind item for this resin grade." };
  return { ok: true };
}

/** The single action of a report whose failed parts all went one way; null when they were split. */
export const actionOf = (regrind: number, scrap: number): PartsReject | null => (regrind > 0 && scrap > 0 ? null : regrind > 0 ? "REGRIND" : scrap > 0 ? "SCRAP" : null);

/**
 * Takes failed parts of a lot out of stock, as SCRAP ledger rows, from one or more bins. The reground ones come back by weight as one
 * regrind lot in staging. Returns that lot's id, if one was made.
 */
export async function rejectParts(tx: Tx, input: {
  lot: Pick<Lot, "id" | "lotNumber" | "supplierLotNo">; from: { locationId: string; regrind: number; scrap: number }[];
  stage: RejectStage; reason: string; report: string; refType?: string; userId?: string;
}): Promise<string | null> {
  const { lot } = input, refType = input.refType ?? "QC";
  for (const f of input.from) {
    const qty = f.regrind + f.scrap;
    if (qty <= 0) continue;
    const took = await tx.stockBalance.updateMany({ where: { lotId: lot.id, locationId: f.locationId, qty: { gte: qty } }, data: { qty: { decrement: qty } } });
    if (took.count !== 1) throw new DomainError(`Not enough of ${lot.lotNumber} left there. Someone may have just moved it; refresh the page.`);
    for (const [part, to] of [[f.regrind, "To regrind"], [f.scrap, "Scrapped"]] as const) {
      if (part > 0) await tx.stockTransaction.create({ data: { type: "SCRAP", lotId: lot.id, locationId: f.locationId, qty: -part, refType, refId: input.report, note: `${to}: ${input.reason}`, userId: input.userId } });
    }
  }
  const regrindParts = input.from.reduce((a, f) => a + f.regrind, 0);
  if (regrindParts <= 0) return null;

  const at = ["regrindLoose"];
  const booking = await bookingOfLot(tx, lot);
  if (!booking) throw new DomainError(`No production booking was found for ${lot.lotNumber}, so its weight isn't known. Scrap the parts instead.`, at);
  if (booking.bom.lines.some((l) => l.kind === "BOP")) throw new DomainError("These parts contain inserts (metal or other bought-out parts), so they can't be reground. Scrap them instead.", at);
  const regrindItemId = await findRegrindItemId(tx as PrismaClient, booking.bom.lines, booking.bom.alternates);
  if (!regrindItemId) throw new DomainError("There is no regrind item for this resin grade. Add one in Materials, or scrap the parts.", at);
  const staging = await tx.location.findFirst({ where: { type: "STAGING", active: true }, orderBy: { code: "asc" } });
  if (!staging) throw new DomainError("There is no staging area set up.");
  const kg = round((regrindParts * Number(booking.bom.partWeightG)) / 1000, 3);
  if (!(kg > 0)) throw new DomainError("The BOM has no part weight, so the regrind can't be weighed. Scrap the parts instead.", at);
  const regrind = await tx.lot.create({
    data: {
      lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: regrindItemId, supplierLotNo: booking.bookingNumber, receivedQty: kg, qcStatus: "APPROVED",
      returnSource: input.stage, returnReason: input.reason, reportRef: input.report,
    },
  });
  await tx.stockBalance.create({ data: { lotId: regrind.id, locationId: staging.id, qty: kg } });
  await tx.stockTransaction.create({ data: { type: "REGRIND_IN", lotId: regrind.id, locationId: staging.id, qty: kg, refType, refId: input.report, note: `${regrindParts} parts of ${lot.lotNumber}`, userId: input.userId } });
  return regrind.id;
}

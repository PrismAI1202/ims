import type { Prisma } from "@prisma/client";
import { DomainError } from "./inventory";

type Tx = Prisma.TransactionClient;

// Packs (child lots `<lot>-P01`…) that Count & label once split moulded parts into. Moulded parts aren't split any more, and a check that
// covers the whole lot (Final QC at assembly, PDI in the FG store) folds the packs still waiting back into the lot they came from.

/** `refType` of packs folded back into their lot. */
export const PACK_JOIN = "PACK_JOIN";

/**
 * Moves what the given packs of a lot hold, in the given places, back onto the lot itself in the same place, with a ledger row each way.
 * Boxes packed from those packs, still in stock there, become boxes of the lot.
 */
export async function joinPacksIn(tx: Tx, lotId: string, packIds: string[], where: Prisma.LocationWhereInput, userId?: string) {
  if (packIds.length === 0) return;
  const held = await tx.stockBalance.findMany({ where: { qty: { gt: 0 }, lotId: { in: packIds }, lot: { parentLotId: lotId }, location: where }, include: { lot: { select: { lotNumber: true } } } });
  for (const h of held) {
    const qty = Number(h.qty), done = Number(h.assembledQty) > 0 ? { assembledQty: h.assembledQty, assembledAt: h.assembledAt, assembledById: h.assembledById } : undefined; // finished at assembly
    const took = await tx.stockBalance.updateMany({ where: { id: h.id, qty: { gte: qty } }, data: { qty: { decrement: qty }, assembledQty: 0 } });
    if (took.count !== 1) throw new DomainError("These parts were just moved by someone else. Refresh the page.");
    await tx.stockBalance.upsert({ where: { lotId_locationId: { lotId, locationId: h.locationId } }, create: { lotId, locationId: h.locationId, qty, ...done }, update: { qty: { increment: qty }, ...(done && { ...done, assembledQty: { increment: h.assembledQty } }) } });
    await tx.stockTransaction.createMany({ data: [
      { type: "TRANSFER", lotId: h.lotId, locationId: h.locationId, qty: -qty, refType: PACK_JOIN, refId: lotId, userId },
      { type: "TRANSFER", lotId, locationId: h.locationId, qty, refType: PACK_JOIN, refId: h.lot.lotNumber, userId },
    ] });
    await tx.fgBox.updateMany({ where: { lotId: h.lotId, locationId: h.locationId, status: "IN_STOCK", dispatchId: null }, data: { lotId } });
  }
}

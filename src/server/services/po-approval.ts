import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";

type Db = PrismaClient;
type By = { id: string; name: string };

// The Store Incharge's half of supplier order approval (the Planner's half is po-requests.ts and Materials to buy). Both decisions
// change only an order that is still PENDING_APPROVAL, so two people can't both decide and a cancelled request is left alone.

async function decided(id: string, count: number, db: Db): Promise<void> {
  if (count === 1) return;
  const po = await db.purchaseOrder.findUnique({ where: { id }, select: { poNumber: true, status: true } });
  if (!po) throw new DomainError("That supplier order no longer exists.");
  if (po.status === "CANCELLED") throw new DomainError(`${po.poNumber} was cancelled by the planner, so there is nothing to decide.`);
  throw new DomainError(`${po.poNumber} has already been decided (${po.status === "REJECTED" ? "rejected" : "approved"}).`);
}

/** Approves an order the Planner asked for: from here it can go to the supplier and be received. */
export async function approvePoRequest(id: string, by: By, db: Db = defaultDb) {
  const r = await db.purchaseOrder.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "APPROVED", decidedAt: new Date(), decidedById: by.id, decidedBy: by.name, rejectReason: null },
  });
  await decided(id, r.count, db);
}

/** Rejects it with a reason. Final: the item goes back to the Planner's To buy list with the reason, and they ask again. */
export async function rejectPoRequest(id: string, reason: string, by: By, db: Db = defaultDb) {
  const why = reason.trim();
  if (why.length < 5) throw new DomainError("Give a reason the planner can act on (at least 5 characters).", ["reason"]);
  const r = await db.purchaseOrder.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "REJECTED", rejectReason: why, decidedAt: new Date(), decidedById: by.id, decidedBy: by.name },
  });
  await decided(id, r.count, db);
}

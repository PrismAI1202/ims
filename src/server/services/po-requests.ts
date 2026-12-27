import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";

type Db = PrismaClient;
const DAY = 86_400_000;

// The Planner's view of supplier orders that needed approval: what is still waiting, what was rejected and why, and what was
// approved lately. Deciding is the Store Incharge's side and is not here.

export interface PoRequest {
  id: string; poNumber: string; supplier: string; status: "WAITING" | "REJECTED" | "APPROVED";
  askedAt: Date; askedBy: string | null; decidedAt: Date | null; decidedBy: string | null; reason: string | null;
  value: number; lines: { itemId: string; code: string; name: string; qty: number; uom: string }[];
}

/** Waiting first, then the latest decisions of the last 30 days. */
export async function poRequests(db: Db = defaultDb, now = new Date()): Promise<PoRequest[]> {
  const pos = await db.purchaseOrder.findMany({
    where: { OR: [{ status: "PENDING_APPROVAL" }, { decidedAt: { gte: new Date(now.getTime() - 30 * DAY) }, status: { not: "CANCELLED" } }] },
    orderBy: { createdAt: "desc" }, take: 200, include: { supplier: true, lines: { include: { item: true } } },
  });
  return pos.map((p): PoRequest => ({
    id: p.id, poNumber: p.poNumber, supplier: p.supplier.name,
    status: p.status === "PENDING_APPROVAL" ? "WAITING" : p.status === "REJECTED" ? "REJECTED" : "APPROVED",
    askedAt: p.createdAt, askedBy: p.requestedBy, decidedAt: p.decidedAt, decidedBy: p.decidedBy, reason: p.rejectReason,
    value: p.lines.reduce((a, l) => a + Number(l.qty) * Number(l.price), 0),
    lines: p.lines.map((l) => ({ itemId: l.itemId, code: l.item.code, name: l.item.name, qty: Number(l.qty), uom: l.item.uom })),
  })).sort((a, b) => Number(b.status === "WAITING") - Number(a.status === "WAITING")
    || (b.decidedAt ?? b.askedAt).getTime() - (a.decidedAt ?? a.askedAt).getTime());
}

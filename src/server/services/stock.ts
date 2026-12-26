import type { PrismaClient } from "@prisma/client";
import { db } from "@/server/db";
import { stockStatus, type StockStatus } from "./stock-status";

export interface ItemStockRow {
  itemId: string;
  code: string;
  name: string;
  category: string;
  uom: string;
  onHand: number; // approved, usable stock
  pendingQc: number;
  minStock: number;
  reorderPoint: number;
  maxStock: number;
  stockTracked: boolean; // returnables: false means the customer owns them, so we never buy them
  status: StockStatus;
}

// On-hand counts only APPROVED/DEVIATED lots; PENDING_QC is shown separately and REJECTED is excluded.
export async function stockByItem(client: PrismaClient = db): Promise<ItemStockRow[]> {
  const [items, balances] = await Promise.all([
    client.item.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    client.stockBalance.findMany({ include: { lot: { select: { itemId: true, qcStatus: true } } } }),
  ]);

  const usable = new Map<string, number>();
  const pending = new Map<string, number>();
  for (const b of balances) {
    const q = Number(b.qty);
    const { itemId, qcStatus } = b.lot;
    if (qcStatus === "APPROVED" || qcStatus === "DEVIATED") usable.set(itemId, (usable.get(itemId) ?? 0) + q);
    else if (qcStatus === "PENDING_QC") pending.set(itemId, (pending.get(itemId) ?? 0) + q);
  }

  return items.map((i) => {
    const onHand = usable.get(i.id) ?? 0;
    const minStock = Number(i.minStock);
    const reorderPoint = Number(i.reorderPoint);
    return {
      itemId: i.id, code: i.code, name: i.name, category: i.category, uom: i.uom,
      onHand, pendingQc: pending.get(i.id) ?? 0,
      minStock, reorderPoint, maxStock: Number(i.maxStock), stockTracked: i.stockTracked,
      status: stockStatus(onHand, { minStock, reorderPoint }),
    };
  });
}

/** Per item: PO quantity still to arrive on open POs, what was asked for but not ordered or approved yet, and QC-approved stock still sitting in staging. */
export async function supplyByItem(client: PrismaClient = db): Promise<Map<string, { openPoQty: number; toPutAway: number; requestedQty: number }>> {
  const [poLines, asks, staged] = await Promise.all([
    client.purchaseOrderLine.findMany({ where: { po: { status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIAL"] } } }, select: { itemId: true, qty: true, receivedQty: true, po: { select: { status: true } } } }),
    client.buyRequestLine.findMany({ where: { status: "WAITING" }, select: { itemId: true, qty: true } }),
    client.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: "STAGING" }, lot: { qcStatus: { in: ["APPROVED", "DEVIATED"] } } },
      select: { qty: true, lot: { select: { itemId: true } } },
    }),
  ]);
  const out = new Map<string, { openPoQty: number; toPutAway: number; requestedQty: number }>();
  const at = (id: string) => out.get(id) ?? out.set(id, { openPoQty: 0, toPutAway: 0, requestedQty: 0 }).get(id)!;
  for (const l of poLines) at(l.itemId)[l.po.status === "PENDING_APPROVAL" ? "requestedQty" : "openPoQty"] += Math.max(Number(l.qty) - Number(l.receivedQty), 0);
  for (const l of asks) at(l.itemId).requestedQty += Number(l.qty);
  for (const b of staged) at(b.lot.itemId).toPutAway += Number(b.qty);
  return out;
}

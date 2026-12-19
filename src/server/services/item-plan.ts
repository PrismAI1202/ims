import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { remainingQty } from "./demand";
import { DomainError } from "./inventory";
import { materialFor } from "./mrp-engine";
import { basePo } from "./po-tracker";
import { applyDuePrices } from "./prices";
import { itemPurchases, type ItemPurchases } from "./stock-price";

type Db = PrismaClient;
const DAY = 86_400_000;

// What the item panel on "Materials to buy" shows beyond the plan's own numbers: the customer orders that use the item, what was
// ordered before, and who supplies it with the delivery time they really take. Read only.

/** One customer PO (all its lines and weeks together): how many parts are still to ship, and what that takes of the item. */
export interface ItemUsage { customer: string; customerPo: string | null; partCodes: string[]; parts: number; firstDue: Date; uses: number }
export interface PastOrder {
  poId: string; poNumber: string; supplierId: string; supplier: string; orderedAt: Date; qty: number; price: number;
  expected: Date | null; firstReceivedAt: Date | null; days: number | null; status: string;
}
export interface ItemSupplier {
  id: string; name: string; price: number | null; // null: bought from before, but no price on file now
  leadTimeDays: number; // what is set on the supplier
  actualDays: number | null; deliveries: number; // the average of real deliveries of this item, and how many
  lastOrderedAt: Date | null;
}
export interface ItemPlan { usage: ItemUsage[]; usesTotal: number; coming: PastOrder[]; orders: PastOrder[]; suppliers: ItemSupplier[]; paid: ItemPurchases }

const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));

export async function itemPlan(itemId: string, opts: { horizonDays: number; scrapPct: number; today?: Date }, db: Db = defaultDb): Promise<ItemPlan> {
  const item = await db.item.findUnique({ where: { id: itemId } });
  if (!item) throw new DomainError("That item doesn't exist.");
  await applyDuePrices(db);
  const now = opts.today ?? new Date();
  const horizonEnd = new Date(new Date(now.toISOString().slice(0, 10)).getTime() + opts.horizonDays * DAY);

  const [boms, poLines, prices, paid] = await Promise.all([
    item.category === "FG" ? [] : db.bom.findMany({ where: { lines: { some: { itemId } } }, include: { mould: true, lines: { where: { itemId } } } }),
    db.purchaseOrderLine.findMany({
      where: { itemId, po: { status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIAL", "CLOSED"] } } },
      include: { po: { include: { supplier: true } }, grnLines: { include: { grn: { select: { createdAt: true } } } } },
    }),
    db.priceMaster.findMany({ where: { itemId, supplier: { active: true } }, include: { supplier: true } }),
    itemPurchases(itemId, db, now),
  ]);

  // Where it is used: for a material, what each customer order takes through the BOM; for a part, the orders themselves.
  const bomOf = new Map(boms.map((b) => [b.fgItemId, b]));
  const demand = await db.demandLine.findMany({
    where: { dueDate: { lte: horizonEnd }, fgItemId: item.category === "FG" ? itemId : { in: [...bomOf.keys()] } },
    include: { customer: true, fgItem: true, customerPo: { select: { poNumber: true } } }, orderBy: { dueDate: "asc" },
  });
  const byPo = new Map<string, ItemUsage>();
  for (const d of demand) {
    if (remainingQty(d) <= 0) continue;
    const parts = remainingQty(d), bom = bomOf.get(d.fgItemId);
    let uses = parts;
    if (bom) {
      const need = materialFor({
        cavities: bom.mould.cavities, partWeightG: Number(bom.partWeightG), runnerWeightG: Number(bom.mould.runnerWeightG ?? 0), scrapPct: opts.scrapPct, lines: [],
      }, parts);
      uses = bom.lines.reduce((a, l) => a + need.qtyOf({ itemId: l.itemId, kind: l.kind, pct: num(l.pct), qtyPerPart: num(l.qtyPerPart) }), 0);
    }
    const customerPo = basePo(d.customerPo?.poNumber ?? d.customerRef), key = `${d.customerId}|${customerPo ?? ""}`;
    const po = byPo.get(key);
    if (!po) byPo.set(key, { customer: d.customer.name, customerPo, partCodes: [d.fgItem.code], parts, firstDue: d.dueDate, uses }); // lines come in due order
    else { po.parts += parts; po.uses += uses; if (!po.partCodes.includes(d.fgItem.code)) po.partCodes.push(d.fgItem.code); }
  }
  const usage = [...byPo.values()].sort((a, b) => b.uses - a.uses); // the orders that take the most first

  // An order counts from the day it was approved (or raised, when it needed no approval) to the first goods received against it.
  const past = poLines.map((l): PastOrder & { open: boolean } => {
    const orderedAt = l.po.decidedAt ?? l.po.createdAt;
    const first = l.grnLines.map((g) => g.grn.createdAt).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    return {
      poId: l.poId, poNumber: l.po.poNumber, supplierId: l.po.supplierId, supplier: l.po.supplier.name, orderedAt, qty: Number(l.qty), price: Number(l.price),
      expected: l.expectedDate, firstReceivedAt: first, days: first ? Math.max(0, Math.round((first.getTime() - orderedAt.getTime()) / DAY)) : null, status: l.po.status,
      open: l.po.status !== "CLOSED" && Number(l.receivedQty) < Number(l.qty),
    };
  }).sort((a, b) => b.orderedAt.getTime() - a.orderedAt.getTime());
  const strip = (p: PastOrder & { open: boolean }): PastOrder => { const { open: _open, ...rest } = p; void _open; return rest; };
  const orders = past.filter((p) => p.status !== "PENDING_APPROVAL");

  const supplierOf = new Map(prices.map((p) => [p.supplierId, { s: p.supplier, price: Number(p.price) as number | null }]));
  for (const l of poLines) {
    if (l.po.status !== "PENDING_APPROVAL" && !supplierOf.has(l.po.supplierId)) supplierOf.set(l.po.supplierId, { s: l.po.supplier, price: null });
  }
  const suppliers = [...supplierOf.values()].map(({ s, price }): ItemSupplier => {
    const mine = orders.filter((o) => o.supplierId === s.id);
    const days = mine.flatMap((o) => (o.days === null ? [] : [o.days]));
    return {
      id: s.id, name: s.name, price, leadTimeDays: s.leadTimeDays, deliveries: days.length,
      actualDays: days.length ? Math.round(days.reduce((a, d) => a + d, 0) / days.length) : null, lastOrderedAt: mine[0]?.orderedAt ?? null,
    };
  }).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.leadTimeDays - b.leadTimeDays);

  return { usage, usesTotal: usage.reduce((a, u) => a + u.uses, 0), coming: past.filter((p) => p.open).map(strip), orders: orders.map(strip), suppliers, paid };
}

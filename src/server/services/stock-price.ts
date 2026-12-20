import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { steps, type PricePoint } from "@/lib/price-history";

type Db = PrismaClient;
const YEAR = 365 * 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

// What we paid for the stock we hold. Every lot received against a PO takes that PO line's price, so an amended PO price corrects the
// figures here too. Stock without a PO price (made here, opening stock, a PO raised at 0) is left out of averages and counted separately.

export interface StockPrice {
  stock: { qty: number; unpriced: number; avg: number | null; value: number }; // usable stock only, the same as "Have" in the plan
  last: { price: number; on: string; supplier: string } | null; // the latest goods received, not the latest order
}

/** For every item that has stock or was ever bought: the average price of what is in stock, and the last price paid. */
export async function stockPrices(db: Db = defaultDb): Promise<Map<string, StockPrice>> {
  const [held, last] = await Promise.all([
    db.$queryRaw<{ itemId: string; qty: number; priced: number; value: number }[]>`
      SELECT l."itemId", SUM(b."qty")::float8 AS "qty", COALESCE(SUM(b."qty") FILTER (WHERE p."price" > 0), 0)::float8 AS "priced",
             COALESCE(SUM(b."qty" * p."price"), 0)::float8 AS "value"
      FROM "StockBalance" b JOIN "Lot" l ON l."id" = b."lotId"
      LEFT JOIN "GrnLine" g ON g."id" = l."grnLineId" LEFT JOIN "PurchaseOrderLine" p ON p."id" = g."poLineId"
      WHERE b."qty" > 0 AND l."qcStatus" IN ('APPROVED', 'DEVIATED') GROUP BY l."itemId"`,
    db.$queryRaw<{ itemId: string; price: number; on: Date; supplier: string }[]>`
      SELECT DISTINCT ON (l."itemId") l."itemId", p."price"::float8 AS "price", l."receivedAt" AS "on", s."name" AS "supplier"
      FROM "Lot" l JOIN "GrnLine" g ON g."id" = l."grnLineId" JOIN "PurchaseOrderLine" p ON p."id" = g."poLineId"
      JOIN "PurchaseOrder" o ON o."id" = p."poId" JOIN "Supplier" s ON s."id" = o."supplierId"
      WHERE p."price" > 0 ORDER BY l."itemId", l."receivedAt" DESC, l."id" DESC`,
  ]);
  const out = new Map<string, StockPrice>();
  for (const h of held) out.set(h.itemId, { stock: { qty: h.qty, unpriced: h.qty - h.priced, avg: h.priced > 0 ? h.value / h.priced : null, value: h.value }, last: null });
  for (const l of last) {
    const row = out.get(l.itemId) ?? { stock: { qty: 0, unpriced: 0, avg: null, value: 0 }, last: null };
    out.set(l.itemId, { ...row, last: { price: l.price, on: iso(l.on), supplier: l.supplier } });
  }
  return out;
}

export interface Purchase { poId: string; poNumber: string; supplierId: string; supplier: string; on: string; qty: number; price: number }
export interface ItemPurchases {
  bought: { qty: number; avg: number | null }; // received in the last 12 months
  purchases: Purchase[]; // every receipt, newest first
  series: { id: string; name: string; points: PricePoint[] }[]; // the price paid over time, per supplier; the latest supplier first
}

/** Everything bought of one item: how much, at what price, from whom. */
export async function itemPurchases(itemId: string, db: Db = defaultDb, now = new Date()): Promise<ItemPurchases> {
  const lots = await db.lot.findMany({
    // Receipts only, not the packs split from them.
    where: { itemId, parentLotId: null, grnLine: { poLine: { price: { gt: 0 } } } }, orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    select: { receivedQty: true, receivedAt: true, grnLine: { select: { poLine: { select: { price: true, po: { select: { id: true, poNumber: true, supplierId: true, supplier: { select: { name: true } } } } } } } } },
  });
  const purchases = lots.map((l): Purchase => {
    const { price, po } = l.grnLine!.poLine;
    return { poId: po.id, poNumber: po.poNumber, supplierId: po.supplierId, supplier: po.supplier.name, on: iso(l.receivedAt), qty: Number(l.receivedQty), price: Number(price) };
  });
  const from = iso(new Date(now.getTime() - YEAR)), recent = purchases.filter((p) => p.on >= from), qty = recent.reduce((a, p) => a + p.qty, 0);
  return {
    bought: { qty, avg: qty > 0 ? recent.reduce((a, p) => a + p.qty * p.price, 0) / qty : null }, purchases,
    series: [...Map.groupBy(purchases, (p) => p.supplierId)].map(([id, ps]) => ({ id, name: ps[0].supplier, points: steps([...ps].reverse().map((p) => ({ date: p.on, price: p.price, source: "po" as const, label: p.poNumber }))) })),
  };
}

export interface OnOrder { value: number; items: number; orders: number }

/** What is still to arrive from suppliers at the prices on those orders: `sent` is approved, `waiting` still needs the Store Incharge. */
export async function onOrderValue(db: Db = defaultDb): Promise<{ sent: OnOrder; waiting: OnOrder }> {
  const lines = await db.purchaseOrderLine.findMany({
    where: { po: { status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIAL"] } } }, select: { itemId: true, poId: true, qty: true, receivedQty: true, price: true, po: { select: { status: true } } },
  });
  const sum = (waiting: boolean): OnOrder => {
    const open = lines.filter((l) => (l.po.status === "PENDING_APPROVAL") === waiting && Number(l.qty) > Number(l.receivedQty));
    return { value: open.reduce((a, l) => a + (Number(l.qty) - Number(l.receivedQty)) * Number(l.price), 0), items: new Set(open.map((l) => l.itemId)).size, orders: new Set(open.map((l) => l.poId)).size };
  };
  return { sent: sum(false), waiting: sum(true) };
}

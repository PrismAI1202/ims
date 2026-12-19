import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { restock, USAGE_DAYS } from "@/lib/consumables";
import { DomainError } from "./inventory";
import { stockByItem, supplyByItem } from "./stock";

type Db = PrismaClient;
const DAY = 86_400_000;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// Consumables (gloves, oil, tape ...) are bought by the Store Incharge. Each day end the store counts them; what is missing was used and
// leaves stock, and the daily use says when to restock. Materials to buy shows the same list, to look at.

/** `refType` of the stock a day-end count takes out (or puts back). */
export const DAY_COUNT = "DAY_COUNT";
const USABLE = { in: ["APPROVED" as const, "DEVIATED" as const] };

export interface ConsumableRow {
  itemId: string; code: string; name: string; uom: string;
  inBins: number;   // what a count is compared with: usable stock in the store's bins
  have: number; coming: number; waiting: number;
  perDay: number; lasts: number | null; order: number; // days it lasts (null: no use recorded yet), and how much to order now (0: nothing)
  supplier: string | null; lastCount: string | null; countedToday: boolean;
}

export async function consumableRows(db: Db = defaultDb, now = new Date()): Promise<ConsumableRow[]> {
  const items = await db.item.findMany({ where: { active: true, category: "CONSUMABLE" }, orderBy: { code: "asc" } });
  if (items.length === 0) return [];
  const ids = items.map((i) => i.id), since = new Date(now.getTime() - USAGE_DAYS * DAY);
  const [stock, supply, bins, used, firsts, counts, prices] = await Promise.all([
    stockByItem(db), supplyByItem(db),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE" }, lot: { itemId: { in: ids }, qcStatus: USABLE } }, select: { qty: true, lot: { select: { itemId: true } } } }),
    db.stockTransaction.findMany({ where: { type: "ISSUE", createdAt: { gte: since }, lot: { itemId: { in: ids } } }, select: { qty: true, lot: { select: { itemId: true } } } }),
    db.lot.groupBy({ by: ["itemId"], where: { itemId: { in: ids } }, _min: { receivedAt: true } }),
    db.consumableCount.groupBy({ by: ["itemId"], where: { itemId: { in: ids } }, _max: { createdAt: true } }),
    db.priceMaster.findMany({ where: { itemId: { in: ids }, supplier: { active: true } }, include: { supplier: true }, orderBy: { price: "asc" } }),
  ]);
  const add = (rows: { qty: unknown; lot: { itemId: string } }[]) => rows.reduce((m, r) => m.set(r.lot.itemId, (m.get(r.lot.itemId) ?? 0) + Number(r.qty)), new Map<string, number>());
  const inBins = add(bins), out = add(used), stockOf = new Map(stock.map((s) => [s.itemId, s]));
  const today = now.toISOString().slice(0, 10);
  return items.map((i) => {
    const s = stockOf.get(i.id), sup = supply.get(i.id), first = firsts.find((f) => f.itemId === i.id)?._min.receivedAt, last = counts.find((c) => c.itemId === i.id)?._max.createdAt ?? null;
    const best = prices.find((p) => p.itemId === i.id)?.supplier;
    const have = (s?.onHand ?? 0) + (s?.pendingQc ?? 0), coming = sup?.openPoQty ?? 0, waiting = sup?.requestedQty ?? 0;
    const r = restock({
      have, coming: coming + waiting, used: -(out.get(i.id) ?? 0), days: first ? Math.min(Math.ceil((now.getTime() - first.getTime()) / DAY), USAGE_DAYS) : 1,
      reorderPoint: Number(i.reorderPoint), maxStock: Number(i.maxStock), leadTimeDays: best?.leadTimeDays ?? null, packSize: i.packSize === null ? null : Number(i.packSize), uom: i.uom,
    });
    return {
      itemId: i.id, code: i.code, name: i.name, uom: i.uom, inBins: r3(inBins.get(i.id) ?? 0), have: r3(have), coming, waiting, ...r,
      supplier: best?.name ?? null, lastCount: last?.toISOString() ?? null, countedToday: last?.toISOString().slice(0, 10) === today,
    };
  });
}

export interface DayCount { itemId: string; counted: number; seen: number } // seen: the stock shown on the sheet that was filled in

/** Saves a day-end count, all or nothing. Less than before was used; more is only put back as far as recent counts took it out. */
export async function saveDayCount(lines: DayCount[], userId?: string, db: Db = defaultDb, now = new Date()) {
  if (lines.length === 0) throw new DomainError("Enter the count of at least one item.");
  if (lines.some((l) => !Number.isFinite(l.counted) || l.counted < 0)) throw new DomainError("A count can't be below 0.", lines.filter((l) => !(l.counted >= 0)).map((l) => `count_${l.itemId}`));
  await db.$transaction(async (tx) => { for (const l of lines) await countOne(tx, l, userId, now); });
}

async function countOne(tx: Prisma.TransactionClient, l: DayCount, userId: string | undefined, now: Date) {
  const field = [`count_${l.itemId}`];
  const item = await tx.item.findUnique({ where: { id: l.itemId } });
  if (!item || item.category !== "CONSUMABLE") throw new DomainError("Only consumables are counted here.");
  const held = await tx.stockBalance.findMany({
    where: { qty: { gt: 0 }, location: { type: "STORAGE" }, lot: { itemId: item.id, qcStatus: USABLE } }, orderBy: [{ lot: { receivedAt: "asc" } }, { id: "asc" }],
  });
  const system = r3(held.reduce((a, b) => a + Number(b.qty), 0));
  if (Math.abs(system - l.seen) > 1e-6) throw new DomainError(`The stock of ${item.code} changed while you were counting (now ${system}). Refresh the page and check that count again.`, field);
  const count = await tx.consumableCount.create({ data: { itemId: item.id, systemQty: system, countedQty: l.counted, countedById: userId, createdAt: now } });
  const move = (lotId: string, locationId: string, qty: number) => tx.stockTransaction.create({ data: { type: "ISSUE", lotId, locationId, qty, refType: DAY_COUNT, refId: count.id, note: "Day-end count", userId, createdAt: now } });

  let used = r3(system - l.counted);
  for (const b of held) { // the oldest stock is used first
    if (used <= 0) break;
    const take = Math.min(used, Number(b.qty));
    const took = await tx.stockBalance.updateMany({ where: { id: b.id, qty: { gte: take } }, data: { qty: { decrement: take } } });
    if (took.count !== 1) throw new DomainError(`The stock of ${item.code} just changed. Refresh the page and try again.`, field);
    await move(b.lotId, b.locationId, -take);
    used = r3(used - take);
  }
  if (used >= 0) return;

  // More than the system has: an earlier count was too low. Only what counts took out in the last week can come back this way.
  let back = -used;
  const taken = await tx.stockTransaction.groupBy({ by: ["lotId", "locationId"], where: { refType: DAY_COUNT, lot: { itemId: item.id }, createdAt: { gte: new Date(now.getTime() - 7 * DAY) } }, _sum: { qty: true }, _max: { createdAt: true } });
  for (const t of taken.sort((a, b) => (b._max.createdAt?.getTime() ?? 0) - (a._max.createdAt?.getTime() ?? 0))) {
    const give = Math.min(back, -Number(t._sum.qty ?? 0));
    if (give <= 0 || !t.locationId) continue;
    await tx.stockBalance.upsert({ where: { lotId_locationId: { lotId: t.lotId, locationId: t.locationId } }, update: { qty: { increment: give } }, create: { lotId: t.lotId, locationId: t.locationId, qty: give } });
    await move(t.lotId, t.locationId, give);
    back = r3(back - give);
  }
  if (back > 0) throw new DomainError(`You counted ${back} ${item.uom} more ${item.code} than the system can explain. Receive it on a GRN, or use Bins, Count a bin, so it can be approved.`, field);
}

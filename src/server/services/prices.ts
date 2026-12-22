import type { PriceChange, PriceSide, Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { priceAt, steps, type PricePoint } from "@/lib/price-history";
import { DomainError } from "./inventory";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

// Prices and their history. A price on file changes in one way only: someone asks, with a reason and a start date (proposePrice), and
// whoever holds price.approve decides (decidePrice). Until then the old price stays in force. Approved changes are kept for good and
// are the history the graphs draw.
//  - BUY:  what a supplier charges us for an item. In force: PriceMaster.price.
//  - SELL: what we charge a customer for a part. A customer's own price if one was approved, otherwise the part's standard price
//          (a SELL change with no customer). In force for the standard price: Item.unitPrice.

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dayOf = (d: Date) => new Date(`${iso(d)}T00:00:00.000Z`);

export interface PriceKey { side: PriceSide; itemId: string; supplierId?: string | null; customerId?: string | null }
const pair = (k: PriceKey) => ({ side: k.side, itemId: k.itemId, supplierId: k.supplierId ?? null, customerId: k.customerId ?? null });
const LATEST = [{ effectiveFrom: "desc" }, { decidedAt: "desc" }] as const satisfies Prisma.PriceChangeOrderByWithRelationInput[];

const inForce = (tx: Tx, k: PriceKey, day: Date) =>
  tx.priceChange.findFirst({ where: { ...pair(k), status: "APPROVED", effectiveFrom: { lte: day } }, orderBy: [...LATEST] });

/**
 * Puts approved prices whose start date has come into force. There is no scheduler: every place that reads the price on file calls this
 * first. It costs one indexed query when nothing is due, and running it twice does no harm.
 */
export async function applyDuePrices(db: Db | Tx = defaultDb, now = new Date()) {
  const today = dayOf(now);
  const due = await db.priceChange.findMany({ where: { status: "APPROVED", appliedAt: null, effectiveFrom: { lte: today } } });
  for (const c of due) {
    const cur = await inForce(db, c, today);
    // An approved first price is what puts the item on the supplier's list.
    if (cur && c.side === "BUY" && c.oldPrice === null && c.requestedById) {
      const key = { itemId: c.itemId, supplierId: c.supplierId! }, data = { price: cur.newPrice, validFrom: cur.effectiveFrom };
      await db.priceMaster.upsert({ where: { itemId_supplierId: key }, create: { ...key, ...data }, update: data });
    } else if (cur && c.side === "BUY") await db.priceMaster.updateMany({ where: { itemId: c.itemId, supplierId: c.supplierId! }, data: { price: cur.newPrice, validFrom: cur.effectiveFrom } });
    if (cur && c.side === "SELL" && !c.customerId) await db.item.update({ where: { id: c.itemId }, data: { unitPrice: cur.newPrice } });
    await db.priceChange.update({ where: { id: c.id }, data: { appliedAt: now } });
  }
}

/** What customers pay per part on a day: their own approved price, else the part's standard price. Parts with neither are left out. */
export async function sellingPrices(pairs: { customerId: string; itemId: string }[], db: Db | Tx = defaultDb, now = new Date()): Promise<Map<string, { price: number; own: boolean }>> {
  const itemIds = [...new Set(pairs.map((p) => p.itemId))], customerIds = [...new Set(pairs.map((p) => p.customerId))];
  if (!itemIds.length) return new Map();
  await applyDuePrices(db, now);
  const [own, items] = await Promise.all([
    db.priceChange.findMany({ where: { side: "SELL", status: "APPROVED", itemId: { in: itemIds }, customerId: { in: customerIds }, effectiveFrom: { lte: dayOf(now) } }, orderBy: [...LATEST] }),
    db.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, unitPrice: true } }),
  ]);
  const standard = new Map(items.map((i) => [i.id, i.unitPrice === null ? null : Number(i.unitPrice)]));
  const ownOf = new Map<string, number>();
  for (const c of own) { const k = sellKey(c.customerId!, c.itemId); if (!ownOf.has(k)) ownOf.set(k, Number(c.newPrice)); }
  const out = new Map<string, { price: number; own: boolean }>();
  for (const p of pairs) {
    const k = sellKey(p.customerId, p.itemId), mine = ownOf.get(k), std = standard.get(p.itemId) ?? null;
    if (mine !== undefined) out.set(k, { price: mine, own: true });
    else if (std !== null) out.set(k, { price: std, own: false });
  }
  return out;
}
export const sellKey = (customerId: string, itemId: string) => `${customerId}|${itemId}`;

// ───────── Asking and deciding ─────────

export interface Person { id: string; name: string }
export interface ProposeInput extends PriceKey { price: number; effectiveFrom: Date; reason: string; attachment?: string; by: Person }

export async function proposePrice(input: ProposeInput, db: Db = defaultDb, now = new Date()): Promise<PriceChange> {
  const reason = input.reason.trim();
  if (!(Number.isFinite(input.price) && input.price > 0)) throw new DomainError("Enter the new price, above zero.", ["price"]);
  if (input.price >= 1e9) throw new DomainError("That price is too large.", ["price"]);
  if (reason.length < 5) throw new DomainError("Give the reason for the change, so the admin can decide.", ["reason"]);
  if (reason.length > 500) throw new DomainError("Keep the reason under 500 characters.", ["reason"]);
  const price = Math.round(input.price * 1e4) / 1e4;
  const start = dayOf(input.effectiveFrom), today = dayOf(now);
  if (start.getTime() > today.getTime() + 366 * DAY) throw new DomainError("The start date can be at most a year ahead.", ["effectiveFrom"]);
  // A supplier often tells us after the date. What we charge can't start in the past: those shipments went out at the old price.
  if (input.side === "SELL" && start < today) throw new DomainError("A selling price can't start in the past.", ["effectiveFrom"]);
  if (input.side === "BUY" && start.getTime() < today.getTime() - 366 * DAY) throw new DomainError("The start date can be at most a year back.", ["effectiveFrom"]);

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Item" WHERE "id" = ${input.itemId} FOR UPDATE`; // one request at a time per item, so two can't both be waiting
    await applyDuePrices(tx, now);
    const item = await tx.item.findUnique({ where: { id: input.itemId } });
    if (!item || !item.active) throw new DomainError("That item isn't active any more.");
    let old: number | null;
    if (input.side === "BUY") {
      const row = await tx.priceMaster.findUnique({ where: { itemId_supplierId: { itemId: item.id, supplierId: input.supplierId ?? "" } } });
      if (row) {
        old = Number(row.price);
        await keepBaseline(tx, { side: "BUY", itemId: item.id, supplierId: row.supplierId }, old, row.validFrom);
      } else { // an item they don't supply yet: this is its first price, and approving it lists the item under them
        if (item.category === "FG" || item.category === "REGRIND") throw new DomainError("Pick something we buy. Finished parts and regrind are made here.", ["itemId"]);
        if (!(await tx.supplier.findFirst({ where: { id: input.supplierId ?? "", active: true } }))) throw new DomainError("Choose an active supplier.");
        old = null;
      }
    } else {
      if (item.category !== "FG") throw new DomainError("Only finished parts have a selling price.");
      if (input.customerId && !(await tx.customer.findFirst({ where: { id: input.customerId, active: true } }))) throw new DomainError("Choose an active customer.");
      const std = item.unitPrice === null ? null : Number(item.unitPrice);
      if (std !== null) await keepBaseline(tx, { side: "SELL", itemId: item.id }, std, today);
      old = input.customerId ? (await sellingPrices([{ customerId: input.customerId, itemId: item.id }], tx, now)).get(sellKey(input.customerId, item.id))?.price ?? null : std;
    }
    if (old === price) throw new DomainError("That is already the price.", ["price"]);
    const waiting = await tx.priceChange.findFirst({ where: { ...pair(input), status: "PENDING" } });
    if (waiting) throw new DomainError(`A change to ₹${Number(waiting.newPrice)} is already waiting for the admin. Withdraw it first to ask for another.`);
    return tx.priceChange.create({
      data: { ...pair(input), oldPrice: old, newPrice: price, effectiveFrom: start, reason, attachment: input.attachment, requestedById: input.by.id, requestedBy: input.by.name, createdAt: now },
    });
  });
}

export async function decidePrice(input: { id: string; approve: boolean; note?: string; by: Person }, db: Db = defaultDb, now = new Date()): Promise<PriceChange> {
  const note = input.note?.trim() || null;
  if (!input.approve && !note) throw new DomainError("Say why it is rejected, so the person who asked knows.", ["note"]);
  return db.$transaction(async (tx) => {
    const c = await tx.priceChange.findUnique({ where: { id: input.id } });
    if (!c) throw new DomainError("That price change doesn't exist any more.");
    if (input.approve && c.side === "BUY" && c.oldPrice !== null && !(await tx.priceMaster.findUnique({ where: { itemId_supplierId: { itemId: c.itemId, supplierId: c.supplierId! } } }))) {
      throw new DomainError("That supplier no longer lists this item, so the price can't be used. Reject it instead.");
    }
    // A selling price approved after the day it was asked for starts today, not in the past.
    const today = dayOf(now);
    const effectiveFrom = c.side === "SELL" && c.effectiveFrom < today ? today : c.effectiveFrom;
    // The status in the filter makes a double tap, or two admins at once, decide it only once.
    const hit = await tx.priceChange.updateMany({
      where: { id: c.id, status: "PENDING" },
      data: { status: input.approve ? "APPROVED" : "REJECTED", effectiveFrom: input.approve ? effectiveFrom : c.effectiveFrom, decidedAt: now, decidedById: input.by.id, decidedBy: input.by.name, decisionNote: note },
    });
    if (hit.count === 0) throw new DomainError("This price change was already decided.");
    if (input.approve) await applyDuePrices(tx, now);
    return tx.priceChange.findUniqueOrThrow({ where: { id: c.id } });
  });
}

/** Takes back a request nobody has decided yet. Only the person who asked can. */
export async function withdrawPrice(id: string, userId: string, db: Db = defaultDb) {
  const hit = await db.priceChange.updateMany({ where: { id, status: "PENDING", requestedById: userId }, data: { status: "WITHDRAWN", decidedAt: new Date() } });
  if (hit.count === 0) throw new DomainError("Only your own request can be withdrawn, and only before it is decided.");
}

// ───────── Set-up: first prices, and items taken off a supplier (called by masters.ts) ─────────

const FILE_REASON = "Price on file when price history started";
/** The first point of a history, for prices that were on file before anyone asked for a change. */
async function keepBaseline(tx: Tx, k: PriceKey, price: number, from: Date) {
  if (await tx.priceChange.count({ where: { ...pair(k), status: "APPROVED" } })) return;
  await tx.priceChange.create({ data: { ...pair(k), newPrice: price, effectiveFrom: dayOf(from), reason: FILE_REASON, status: "APPROVED", decidedAt: from, appliedAt: from } });
}

const ASK = "Prices change through \"Change price\" under Customers & suppliers, with a reason, and an admin approves them.";

/** Lists an item under a supplier. A new pair's first price is part of setting it up; a pair that already has a price must ask. */
export async function setFirstPrice(tx: Tx, itemId: string, supplierId: string, price: number, now = new Date()) {
  const k = { side: "BUY" as const, itemId, supplierId };
  const row = await tx.priceMaster.findUnique({ where: { itemId_supplierId: { itemId, supplierId } } });
  if (row) {
    if (Number(row.price) !== price) throw new DomainError(ASK, ["price"]);
    return row;
  }
  // Taking an item off the list and putting it back at another price would be a change nobody approved.
  const last = await tx.priceChange.findFirst({ where: { ...pair(k), status: "APPROVED" }, orderBy: [...LATEST] });
  if (last && Number(last.newPrice) !== price) throw new DomainError(`This supplier's last price for the item was ₹${Number(last.newPrice)}. Add it at that price, then ask for the change. ${ASK}`, ["price"]);
  const made = await tx.priceMaster.create({ data: { itemId, supplierId, price, validFrom: now } });
  if (!last) await tx.priceChange.create({ data: { ...pair(k), newPrice: price, effectiveFrom: dayOf(now), reason: "First price, when the item was added to this supplier", status: "APPROVED", decidedAt: now, appliedAt: now } });
  return made;
}

/** The same for a part's standard selling price. */
export async function setFirstSellingPrice(tx: Tx, itemId: string, price: number, now = new Date()) {
  const item = await tx.item.findUniqueOrThrow({ where: { id: itemId } });
  if (item.unitPrice !== null) {
    if (Number(item.unitPrice) !== price) throw new DomainError(ASK, ["unitPrice"]);
    return;
  }
  await tx.item.update({ where: { id: itemId }, data: { unitPrice: price } });
  await keepBaseline(tx, { side: "SELL", itemId }, price, now);
}

/** Takes items off a supplier's list. Their price history stays, and a request still waiting for them is closed. */
export async function removePrices(tx: Tx, where: Prisma.PriceMasterWhereInput) {
  const rows = await tx.priceMaster.findMany({ where });
  for (const r of rows) {
    await keepBaseline(tx, { side: "BUY", itemId: r.itemId, supplierId: r.supplierId }, Number(r.price), r.validFrom);
    await tx.priceChange.updateMany({
      where: { side: "BUY", itemId: r.itemId, supplierId: r.supplierId, status: "PENDING" },
      data: { status: "WITHDRAWN", decidedAt: new Date(), decisionNote: "The item was taken off this supplier's list." },
    });
  }
  return (await tx.priceMaster.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })).count;
}

// ───────── Reading: histories and requests ─────────

export interface PriceSeries { id: string; name: string; points: PricePoint[]; current: number | null }

const approvedPoint = (c: { effectiveFrom: Date; newPrice: Prisma.Decimal }, label?: string): PricePoint => ({ date: iso(c.effectiveFrom), price: Number(c.newPrice), source: "approved", label });
const OLDEST = [{ effectiveFrom: "asc" }, { decidedAt: "asc" }] as const satisfies Prisma.PriceChangeOrderByWithRelationInput[];

/**
 * What every supplier of an item has charged over time. Before price history started, the prices on past POs fill the gap; from then
 * on only approved prices count, so a one-off price on a PO doesn't move the line.
 */
export async function buyingHistory(itemId: string, db: Db = defaultDb, now = new Date()): Promise<PriceSeries[]> {
  await applyDuePrices(db, now);
  const [masters, changes, lines] = await Promise.all([
    db.priceMaster.findMany({ where: { itemId }, include: { supplier: { select: { name: true, active: true } } } }),
    db.priceChange.findMany({ where: { side: "BUY", itemId, status: "APPROVED" }, orderBy: [...OLDEST] }),
    db.purchaseOrderLine.findMany({
      where: { itemId, po: { status: { in: ["APPROVED", "PARTIAL", "CLOSED"] } } }, orderBy: { po: { createdAt: "asc" } },
      select: { price: true, po: { select: { supplierId: true, poNumber: true, createdAt: true } } },
    }),
  ]);
  return masters.map((m) => {
    const mine = changes.filter((c) => c.supplierId === m.supplierId).map((c) => approvedPoint(c));
    const start = mine[0]?.date ?? iso(now);
    const before = lines.filter((l) => l.po.supplierId === m.supplierId && iso(l.po.createdAt) < start)
      .map((l): PricePoint => ({ date: iso(l.po.createdAt), price: Number(l.price), source: "po", label: l.po.poNumber }));
    const onFile: PricePoint[] = mine.length ? mine : [{ date: before.length ? iso(now) : iso(m.validFrom), price: Number(m.price), source: "file" }];
    return { id: m.supplierId, name: m.supplier.name, points: steps([...before, ...onFile]), current: Number(m.price) };
  }).sort((a, b) => a.current - b.current);
}

/** What one customer has been charged for a part over time: the standard price until the customer got a price of its own. */
export async function sellingHistory(customerId: string, itemId: string, db: Db = defaultDb, now = new Date()): Promise<{ points: PricePoint[]; current: number | null; own: boolean; standard: number | null }> {
  const cur = (await sellingPrices([{ customerId, itemId }], db, now)).get(sellKey(customerId, itemId));
  const [changes, item] = await Promise.all([
    db.priceChange.findMany({ where: { side: "SELL", itemId, status: "APPROVED", OR: [{ customerId }, { customerId: null }] }, orderBy: [...OLDEST] }),
    db.item.findUnique({ where: { id: itemId }, select: { unitPrice: true } }),
  ]);
  const own = changes.filter((c) => c.customerId).map((c) => approvedPoint(c));
  const std = changes.filter((c) => !c.customerId).map((c) => approvedPoint(c, "Standard price")).filter((p) => !own.length || p.date < own[0].date);
  const standard = item?.unitPrice == null ? null : Number(item.unitPrice);
  const points = own.length || std.length ? [...std, ...own] : standard === null ? [] : [{ date: iso(now), price: standard, source: "file" as const, label: "Standard price" }];
  return { points: steps(points), current: cur?.price ?? null, own: cur?.own ?? false, standard };
}

const WITH = { item: { select: { code: true, name: true, uom: true } }, supplier: { select: { name: true } }, customer: { select: { name: true } } } as const;
export type PriceRequest = Prisma.PriceChangeGetPayload<{ include: typeof WITH }>;

/** Every request and decision on one price, newest first. For a customer this includes the part's standard price. */
export function priceLog(k: PriceKey, db: Db = defaultDb): Promise<PriceRequest[]> {
  const who = k.side === "SELL" && k.customerId ? { OR: [{ customerId: k.customerId }, { customerId: null }] } : { supplierId: k.supplierId ?? null, customerId: k.customerId ?? null };
  return db.priceChange.findMany({ where: { side: k.side, itemId: k.itemId, ...who }, orderBy: [{ createdAt: "desc" }, { decidedAt: "desc" }], take: 100, include: WITH });
}

export function waitingPrices(sides: PriceSide[], db: Db = defaultDb, take = 200): Promise<PriceRequest[]> {
  return db.priceChange.findMany({ where: { status: "PENDING", side: { in: sides } }, orderBy: { createdAt: "asc" }, take, include: WITH });
}

/** What was decided lately. Rows written when history started, and first prices, were nobody's request and are left out. */
export function decidedPrices(sides: PriceSide[], db: Db = defaultDb, now = new Date()): Promise<PriceRequest[]> {
  return db.priceChange.findMany({
    where: { status: { in: ["APPROVED", "REJECTED"] }, side: { in: sides }, requestedById: { not: null }, decidedAt: { gte: new Date(now.getTime() - 90 * DAY) } },
    orderBy: { decidedAt: "desc" }, take: 100, include: WITH,
  });
}

/** The graph behind a request, and what others charge for the same thing. */
export async function requestContext(r: PriceRequest, db: Db = defaultDb, now = new Date()): Promise<{ points: PricePoint[]; others: { name: string; price: number }[] }> {
  if (r.side === "BUY") {
    const all = await buyingHistory(r.itemId, db, now);
    return { points: all.find((s) => s.id === r.supplierId)?.points ?? [], others: all.filter((s) => s.id !== r.supplierId && s.current !== null).map((s) => ({ name: s.name, price: s.current! })) };
  }
  if (r.customerId) {
    const h = await sellingHistory(r.customerId, r.itemId, db, now);
    return { points: h.points, others: h.standard === null ? [] : [{ name: "Standard price", price: h.standard }] };
  }
  const std = await db.priceChange.findMany({ where: { side: "SELL", itemId: r.itemId, customerId: null, status: "APPROVED" }, orderBy: [...OLDEST] });
  return { points: steps(std.map((c) => approvedPoint(c))), others: [] };
}

export { priceAt };

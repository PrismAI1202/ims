import type { WhyUse } from "@/lib/mrp-why";
import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { groupForPos } from "@/lib/po-groups";
import { createPurchaseOrderIn, DomainError, nextNumber } from "./inventory";
import { planMrp, supplierLines, suppliersFor, type SupplierChoice } from "./mrp";
import { stockByItem } from "./stock";
import { stockPrices } from "./stock-price";

type Db = PrismaClient;
type By = { id: string; name: string };
const DAY = 86_400_000;

// What the planner asks the store to buy: items, quantities and dates, never a supplier or a price. The store incharge sees all the
// waiting lines added up per item, chooses who to buy from, and raises the supplier orders, which need no second approval.

const lock = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(7361002)`;

export interface AskInput {
  lines: { itemId: string; qty: number; neededBy?: Date | null }[];
  /** The part it is for, when asked from the machine plan. */
  fgItemId?: string | null; parts?: number | null; poNumbers?: string[];
}

export async function askToBuy(input: AskInput, by: By, db: Db = defaultDb) {
  if (input.lines.length === 0) throw new DomainError("Choose at least one item to ask for.");
  if (new Set(input.lines.map((l) => l.itemId)).size !== input.lines.length) throw new DomainError("Each item may appear once in a request.");
  const items = new Map((await db.item.findMany({ where: { id: { in: input.lines.map((l) => l.itemId) }, active: true } })).map((i) => [i.id, i]));
  for (const l of input.lines) {
    const item = items.get(l.itemId);
    if (!item || item.category === "FG" || item.category === "REGRIND") throw new DomainError("One of these items can't be bought.");
    if (!(l.qty > 0) || l.qty > 1e9) throw new DomainError(`Quantity for ${item.code} must be above 0.`, [`qty_${l.itemId}`]);
  }
  const parts = input.fgItemId && Number.isInteger(input.parts) && input.parts! > 0 ? input.parts! : null;
  if (input.fgItemId && !(await db.item.count({ where: { id: input.fgItemId, category: "FG" } }))) throw new DomainError("That part doesn't exist.");
  return db.$transaction(async (tx) => {
    await lock(tx);
    return tx.buyRequest.create({
      data: {
        requestNumber: await nextNumber(tx, "BR", "buyRequest"), fgItemId: input.fgItemId || null, parts, poNumbers: [...new Set(input.poNumbers ?? [])].slice(0, 50),
        createdById: by.id, createdBy: by.name, lines: { create: input.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, neededBy: l.neededBy ?? null })) },
      }, include: { lines: true },
    });
  });
}

// ── The store incharge's side ──

export interface AskedLine { id: string; number: string; part: string | null; partName: string | null; parts: number | null; poNumbers: string[]; qty: number; neededBy: Date | null; by: string | null; at: Date }
export interface ToOrder {
  itemId: string; code: string; name: string; uom: string; category: string; policy: "KANBAN" | "ROP";
  asked: number; neededBy: Date | null; have: number; pendingQc: number; onOrder: number; waiting: number;
  options: SupplierChoice[]; lastPaid: { price: number; on: string; supplier: string } | null; requests: AskedLine[];
  why: WhyUse[]; // the customer orders that need it now, for a request that names none itself
}

/** Every item the planner is waiting for, once, with all its requests added up. The one needed first comes first. */
export async function materialsToOrder(db: Db = defaultDb): Promise<ToOrder[]> {
  const lines = await db.buyRequestLine.findMany({ where: { status: "WAITING" }, include: { item: true, request: true }, orderBy: [{ request: { createdAt: "asc" } }] });
  if (lines.length === 0) return [];
  const ids = [...new Set(lines.map((l) => l.itemId))], fgIds = [...new Set(lines.flatMap((l) => l.request.fgItemId ?? []))];
  const [stock, pos, options, paid, plan, fgs] = await Promise.all([
    stockByItem(db),
    db.purchaseOrderLine.findMany({ where: { itemId: { in: ids }, po: { status: { in: ["PENDING_APPROVAL", "APPROVED", "PARTIAL"] } } }, select: { itemId: true, qty: true, receivedQty: true, po: { select: { status: true } } } }),
    suppliersFor(db, ids), stockPrices(db), planOf(db), db.item.findMany({ where: { id: { in: fgIds } }, select: { id: true, code: true, name: true } }),
  ]);
  const stockOf = new Map(stock.map((s) => [s.itemId, s])), fgOf = new Map(fgs.map((f) => [f.id, f]));
  const out = new Map<string, ToOrder>();
  for (const l of lines) {
    let r = out.get(l.itemId);
    if (!r) {
      const s = stockOf.get(l.itemId), open = (waiting: boolean) => pos.filter((p) => p.itemId === l.itemId && (p.po.status === "PENDING_APPROVAL") === waiting).reduce((a, p) => a + Math.max(0, Number(p.qty) - Number(p.receivedQty)), 0);
      r = {
        itemId: l.itemId, code: l.item.code, name: l.item.name, uom: l.item.uom, category: l.item.category, policy: plan.get(l.itemId)?.policy ?? "ROP", asked: 0, neededBy: null,
        have: s?.onHand ?? 0, pendingQc: s?.pendingQc ?? 0, onOrder: open(false), waiting: open(true), options: options.get(l.itemId) ?? [], lastPaid: paid.get(l.itemId)?.last ?? null, requests: [], why: plan.get(l.itemId)?.why ?? [],
      };
      out.set(l.itemId, r);
    }
    const fg = l.request.fgItemId ? fgOf.get(l.request.fgItemId) : undefined;
    r.asked = Math.round((r.asked + Number(l.qty)) * 1000) / 1000;
    if (l.neededBy && (!r.neededBy || l.neededBy < r.neededBy)) r.neededBy = l.neededBy;
    r.requests.push({ id: l.id, number: l.request.requestNumber, part: fg?.code ?? null, partName: fg?.name ?? null, parts: l.request.parts, poNumbers: l.request.poNumbers, qty: Number(l.qty), neededBy: l.neededBy, by: l.request.createdBy, at: l.request.createdAt });
  }
  return [...out.values()].sort((a, b) => (a.neededBy?.getTime() ?? Infinity) - (b.neededBy?.getTime() ?? Infinity) || a.code.localeCompare(b.code));
}

const planOf = async (db: Db) => new Map((await planMrp({ horizonDays: 90, scrapPct: 2 }, db)).rows.map((r) => [r.itemId, r]));

/** Automotive material goes on its own order; the plan knows which items automotive parts use. */
async function policyOf(db: Db) {
  const by = await planOf(db);
  return (id: string) => by.get(id)?.policy ?? "ROP";
}

/** How many items wait to be ordered. */
export const toOrderCount = async (db: Db = defaultDb) => (await db.buyRequestLine.groupBy({ by: ["itemId"], where: { status: "WAITING" } })).length;

export interface OrderInput {
  /** `lineIds`: the requests the person saw behind the total. Only those are closed, so one that came in meanwhile keeps waiting. */
  selections: { itemId: string; lineIds: string[]; supplierId?: string; qty?: number; price?: number; expectedDate?: Date }[];
  needsApproval?: boolean; expedite?: boolean; expediteNote?: string; priceReason?: string;
}

/** Raises the supplier orders for these items, one per supplier, and closes their requests. All or nothing. */
export async function orderAsked(input: OrderInput, by: By, db: Db = defaultDb) {
  if (input.selections.length === 0) throw new DomainError("Select at least one item to order.");
  if (new Set(input.selections.map((s) => s.itemId)).size !== input.selections.length) throw new DomainError("Each item may appear once.");
  const [options, policy] = await Promise.all([suppliersFor(db, input.selections.map((s) => s.itemId)), policyOf(db)]);
  return db.$transaction(async (tx) => {
    await lock(tx);
    const waiting = await tx.buyRequestLine.findMany({ where: { id: { in: input.selections.flatMap((s) => s.lineIds) }, status: "WAITING" }, include: { item: true } });
    const wanted = input.selections.map((s) => {
      const mine = waiting.filter((w) => w.itemId === s.itemId);
      if (mine.length === 0 || mine.length !== s.lineIds.length) throw new DomainError("A request for one of these items was ordered, rejected or taken back meanwhile. Refresh the page and check the totals.");
      return { ...s, code: mine[0].item.code, policy: policy(s.itemId), options: options.get(s.itemId) ?? [], qty: s.qty ?? mine.reduce((a, w) => a + Number(w.qty), 0) };
    });
    const lines = supplierLines(wanted, input.priceReason), made = [];
    for (const g of groupForPos(lines)) {
      const po = await createPurchaseOrderIn(tx, {
        supplierId: g.supplierId, segment: g.segment, userId: by.id, userName: by.name, needsApproval: input.needsApproval, expedite: input.expedite, expediteNote: input.expediteNote, priceReason: input.priceReason,
        lines: g.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, price: l.price, expectedDate: l.expectedDate })),
      });
      const ids = input.selections.filter((s) => g.lines.some((l) => l.itemId === s.itemId)).flatMap((s) => s.lineIds);
      await tx.buyRequestLine.updateMany({ where: { id: { in: ids } }, data: { status: "ORDERED", poId: po.id, decidedAt: new Date(), decidedById: by.id, decidedBy: by.name } });
      made.push(po);
    }
    return made;
  }, { timeout: 30_000 });
}

/** Says no to requests, with a reason the planner sees. */
export async function rejectAsked(lineIds: string[], reason: string, by: By, db: Db = defaultDb) {
  const why = reason.trim();
  if (why.length < 5) throw new DomainError("Give a reason the planner can act on (at least 5 characters).", ["reason"]);
  await close(lineIds, { status: "REJECTED", reason: why.slice(0, 300) }, by, db);
}

/** The planner takes back a request that isn't ordered yet. */
export const takeBackAsked = (lineIds: string[], by: By, db: Db = defaultDb) => close(lineIds, { status: "CANCELLED" }, by, db);

async function close(ids: string[], data: Prisma.BuyRequestLineUpdateManyMutationInput, by: By, db: Db) {
  await db.$transaction(async (tx) => {
    await lock(tx);
    const r = await tx.buyRequestLine.updateMany({ where: { id: { in: ids }, status: "WAITING" }, data: { ...data, decidedAt: new Date(), decidedById: by.id, decidedBy: by.name } });
    if (r.count === 0 || r.count !== new Set(ids).size) throw new DomainError("This request has already been ordered, rejected or taken back. Refresh the page.");
  });
}

// ── The planner's side ──

export interface MyAsk {
  id: string; number: string; at: Date; by: string | null; part: string | null; parts: number | null;
  lines: { id: string; itemId: string; code: string; qty: number; uom: string; neededBy: Date | null; status: "WAITING" | "ORDERED" | "REJECTED"; by: string | null; decidedAt: Date | null; reason: string | null; po: { id: string; number: string; status: string; sent: boolean; accepted: boolean; due: Date | null } | null }[];
}

/** What was asked for: everything still waiting, and the rest of the last 30 days. Waiting first, then the newest. */
export async function askedRequests(db: Db = defaultDb, now = new Date()): Promise<MyAsk[]> {
  const list = await db.buyRequest.findMany({
    where: { lines: { some: { OR: [{ status: "WAITING" }, { status: { in: ["ORDERED", "REJECTED"] }, decidedAt: { gte: new Date(now.getTime() - 30 * DAY) } }] } } }, orderBy: { createdAt: "desc" }, take: 200,
    include: { lines: { where: { status: { not: "CANCELLED" } }, include: { item: true, po: { include: { lines: { select: { itemId: true, expectedDate: true } } } } }, orderBy: { item: { code: "asc" } } } },
  });
  const fg = new Map((await db.item.findMany({ where: { id: { in: list.flatMap((r) => r.fgItemId ?? []) } }, select: { id: true, code: true } })).map((i) => [i.id, i.code]));
  return list.map((r): MyAsk => ({
    id: r.id, number: r.requestNumber, at: r.createdAt, by: r.createdBy, part: r.fgItemId ? fg.get(r.fgItemId) ?? null : null, parts: r.parts,
    lines: r.lines.map((l) => ({
      id: l.id, itemId: l.itemId, code: l.item.code, qty: Number(l.qty), uom: l.item.uom, neededBy: l.neededBy, status: l.status as "WAITING" | "ORDERED" | "REJECTED", by: l.decidedBy, decidedAt: l.decidedAt, reason: l.reason,
      po: l.po && { id: l.po.id, number: l.po.poNumber, status: l.po.status, sent: !!l.po.sentAt, accepted: !!l.po.acceptedAt, due: l.po.lines.find((x) => x.itemId === l.itemId)?.expectedDate ?? null },
    })),
  })).sort((a, b) => Number(b.lines.some((l) => l.status === "WAITING")) - Number(a.lines.some((l) => l.status === "WAITING")));
}

import { Prisma, type PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { fillOrders, type BoxSum, type LooseLot, type OrderFill } from "@/lib/fg-orders";
import { basePo, poKeyOf } from "@/lib/po-key";
import { storeOfLocation } from "@/lib/stores";
import { usualCustomer } from "./fg";

type Db = PrismaClient;
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

// What the Finished goods screen shows: open customer orders with what is packed for them, lots QA still has to check, boxes for stock, and
// every box. lib/fg-orders.ts does the sharing out.

export interface FgOrder extends OrderFill {
  id: string; poKey: string; po: string; customerId: string; customer: string; fgItemId: string; code: string; name: string;
  due: string; open: number; ordered: number; sent: number; boxSize: number | null;
}
export interface QaLot { lot: string; code: string; name: string; pos: string[]; customer: string; boxes: number; qty: number; loose: number; due: string | null; days: number; note: string | null }
export interface StockPart { fgItemId: string; code: string; name: string; customer: string | null; boxes: number; qty: number; loose: number; oldest: string | null; boxSize: number | null }
export interface FgOverview { orders: FgOrder[]; waiting: QaLot[]; held: QaLot[]; stock: StockPart[]; leftovers: { parts: number; lots: number }; today: string }

const lineSelect = {
  id: true, customerId: true, fgItemId: true, dueDate: true, qty: true, shippedQty: true, customerRef: true, customerPoId: true,
  customer: { select: { name: true } }, customerPo: { select: { poNumber: true } },
} satisfies Prisma.DemandLineSelect;
export const poName = (l: { customerRef: string | null; customerPo: { poNumber: string } | null }) => l.customerPo?.poNumber ?? basePo(l.customerRef) ?? "No PO number";
const pdiOf = (s: string): BoxSum["pdi"] => (s === "HOLD" ? "hold" : s === "PENDING" ? "wait" : "ok");

/**
 * How many of each part go in a box: the size most of its boxes have had. A part never boxed yet goes by its BOM: 0.002 of a carton per part
 * is 500 to a carton. A bag for each part (1 per part) is not a box.
 */
export async function boxSizes(db: Db = defaultDb, fgItemId?: string): Promise<Map<string, number>> {
  const one = fgItemId ? Prisma.sql`AND l."itemId" = ${fgItemId}` : Prisma.empty;
  const carton = { item: { category: "PACKAGING", uom: { in: ["NOS", "PCS", "EA"] } } } satisfies Prisma.BomLineWhereInput;
  const [rows, lines, master] = await Promise.all([
    db.$queryRaw<{ itemId: string; qty: number }[]>`SELECT DISTINCT ON (l."itemId") l."itemId", b."qty" FROM "FgBox" b JOIN "Lot" l ON l."id" = b."lotId" WHERE TRUE ${one} GROUP BY 1, 2 ORDER BY 1, COUNT(*) DESC, 2 DESC`,
    db.bomLine.findMany({ where: { ...carton, bom: { fgItemId }, qtyPerPart: { gt: 0, lt: 1 } }, select: { qtyPerPart: true, bom: { select: { fgItemId: true } } } }),
    db.masterBomLine.findMany({ where: { ...carton, masterBom: { fgItemId }, qty: { gt: 0, lt: 1 } }, select: { qty: true, masterBom: { select: { fgItemId: true } } } }),
  ]);
  const sizes = new Map<string, number>();
  for (const l of [...lines.map((l) => ({ id: l.bom.fgItemId, per: Number(l.qtyPerPart) })), ...master.map((l) => ({ id: l.masterBom.fgItemId, per: Number(l.qty) }))]) sizes.set(l.id, Math.max(sizes.get(l.id) ?? 0, Math.round(1 / l.per)));
  for (const r of rows) sizes.set(r.itemId, r.qty);
  return sizes;
}

/** Parts in the FG store that aren't in a box yet, lot by lot, oldest first. Staging, WIP and assembly aren't ready to pack. */
async function looseLots(db: Db, fgItemId?: string) {
  const [balances, boxed] = await Promise.all([
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, lot: { itemId: fgItemId, item: { category: "FG" }, qcStatus: { in: ["APPROVED", "DEVIATED"] } } }, orderBy: { lot: { receivedAt: "asc" } },
      select: { qty: true, lotId: true, locationId: true, location: { select: { code: true, type: true, rack: true, store: true, active: true } }, lot: { select: { lotNumber: true, itemId: true, pdiStatus: true, pdiNote: true, pdiAt: true, receivedAt: true, item: { select: { code: true, name: true } }, parentLot: { select: { lotNumber: true } } } } },
    }),
    db.fgBox.groupBy({ by: ["lotId", "locationId"], where: { status: "IN_STOCK", lot: { itemId: fgItemId } }, _sum: { qty: true } }),
  ]);
  const inBoxes = new Map(boxed.map((b) => [`${b.lotId}|${b.locationId}`, b._sum.qty ?? 0]));
  return balances.filter((b) => b.location.active && b.location.type !== "ASSEMBLY" && b.location.type !== "STAGING" && storeOfLocation(b.location) !== "WIP").flatMap((b) => {
    const free = Math.floor(Number(b.qty) - (inBoxes.get(`${b.lotId}|${b.locationId}`) ?? 0));
    return free > 0 ? [{ itemId: b.lot.itemId, item: b.lot.item, lotId: b.lotId, lot: b.lot.lotNumber, row: b.lot, bin: b.location.code, free, pdi: pdiOf(b.lot.pdiStatus) }] : [];
  });
}

export async function fgOverview(db: Db = defaultDb, now = new Date()): Promise<FgOverview> {
  const [lines, boxes, loose, sizes] = await Promise.all([
    db.demandLine.findMany({ where: { type: { in: ["FIRM", "SPOT"] } }, select: { ...lineSelect, fgItem: { select: { code: true, name: true } } } }).then((all) => all.filter((l) => l.qty > l.shippedQty)),
    db.fgBox.findMany({
      where: { status: "IN_STOCK" }, orderBy: { producedDate: "asc" },
      select: {
        qty: true, lotId: true, producedDate: true, demandLine: { select: { dueDate: true, customerId: true, customerPoId: true, customerRef: true, customerPo: { select: { poNumber: true } } } }, customer: { select: { name: true } },
        lot: { select: { lotNumber: true, itemId: true, pdiStatus: true, pdiNote: true, pdiAt: true, receivedAt: true, item: { select: { code: true, name: true } }, parentLot: { select: { lotNumber: true } } } },
      },
    }),
    looseLots(db), boxSizes(db),
  ]);

  const usable = new Map<string, number[]>();
  // PDI comes after packing, so loose parts waiting for it can be packed; only held lots can't.
  for (const l of loose) if (l.pdi !== "hold") usable.set(l.itemId, [...(usable.get(l.itemId) ?? []), l.free]);
  const { rows, looseLeft } = fillOrders(
    lines.map((l) => ({
      id: l.id, poKey: poKeyOf(l), po: poName(l), customerId: l.customerId, customer: l.customer.name, fgItemId: l.fgItemId, code: l.fgItem.code, name: l.fgItem.name,
      due: iso(l.dueDate), open: l.qty - l.shippedQty, ordered: l.qty, sent: l.shippedQty, boxSize: sizes.get(l.fgItemId) ?? null,
    })),
    boxes.map((b) => ({ fgItemId: b.lot.itemId, poKey: b.demandLine ? poKeyOf(b.demandLine) : null, pdi: pdiOf(b.lot.pdiStatus), qty: b.qty })), usable, sizes,
  );

  const qa = new Map<string, QaLot & { hold: boolean }>(), stock = new Map<string, StockPart>();
  // Packs Count & label once split a lot into are that lot here, as PDI decides for all of it.
  const keyOf = (lot: { lotNumber: string; parentLot: { lotNumber: string } | null }) => lot.parentLot?.lotNumber ?? lot.lotNumber;
  const lotRow = (lot: (typeof loose)[number]["row"]) => {
    const id = keyOf(lot);
    const r = qa.get(id) ?? { lot: id, code: lot.item.code, name: lot.item.name, pos: [], customer: "", boxes: 0, qty: 0, loose: 0, due: null, days: Math.floor((now.getTime() - (lot.pdiAt ?? lot.receivedAt).getTime()) / DAY), note: lot.pdiNote, hold: pdiOf(lot.pdiStatus) === "hold" };
    qa.set(id, r);
    return r;
  };
  const isFor = (r: QaLot, po: string, due: string | null, customer: string) => {
    if (!r.pos.includes(po)) r.pos.push(po);
    if (due && (!r.due || due < r.due)) r.due = due;
    r.customer ||= customer;
  };
  for (const b of boxes) {
    const { lot } = b, pdi = pdiOf(lot.pdiStatus);
    if (pdi !== "ok") {
      const r = lotRow(lot);
      r.boxes++; r.qty += b.qty;
      isFor(r, b.demandLine ? poName(b.demandLine) : "For stock", b.demandLine ? iso(b.demandLine.dueDate) : null, b.customer.name);
    }
    if (!b.demandLine) {
      const r = stock.get(lot.itemId) ?? { fgItemId: lot.itemId, code: lot.item.code, name: lot.item.name, customer: b.customer.name, boxes: 0, qty: 0, loose: 0, oldest: iso(b.producedDate), boxSize: sizes.get(lot.itemId) ?? null };
      r.boxes++; r.qty += b.qty; stock.set(lot.itemId, r);
    }
  }
  for (const l of loose) {
    if (l.pdi === "ok") continue;
    const r = lotRow(l.row);
    r.loose += l.free; r.qty += l.free;
  }
  // Loose parts waiting for PDI can be packed, so they are counted as loose for the orders; say which orders they'd go to.
  for (const l of loose) {
    if (l.pdi !== "wait") continue;
    const r = qa.get(keyOf(l.row))!;
    if (r.pos.length) continue;
    for (const o of rows) if (o.fgItemId === l.itemId && o.loose > 0) isFor(r, o.po, o.due, o.customer);
  }
  for (const r of qa.values()) if (r.pos.length === 0) r.pos.push(r.hold ? "No PO" : "For stock"); // loose parts no open order needs
  // Parts no order needs: a full box or more can be packed for stock; less than that is a leftover.
  const left = { parts: 0, lots: 0 };
  for (const l of loose) {
    if (l.pdi === "hold") continue;
    const spare = looseLeft.get(l.itemId) ?? 0, size = sizes.get(l.itemId) ?? 1;
    if (l.free < size) { left.parts += l.free; left.lots++; }
    if (spare < size) continue;
    const r = stock.get(l.itemId) ?? { fgItemId: l.itemId, code: l.item.code, name: l.item.name, customer: null, boxes: 0, qty: 0, loose: 0, oldest: null, boxSize: sizes.get(l.itemId) ?? null };
    r.loose = spare; stock.set(l.itemId, r);
  }
  for (const r of qa.values()) r.pos.sort((a, b) => Number(a === "For stock") - Number(b === "For stock") || a.localeCompare(b));
  const lots = [...qa.values()].sort((a, b) => b.days - a.days);
  const urgent = lots.filter((l) => !l.hold).sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9")); // QA checks what is due first
  return { orders: rows, waiting: urgent, held: lots.filter((l) => l.hold), stock: [...stock.values()].sort((a, b) => b.qty + b.loose - a.qty - a.loose), leftovers: left, today: iso(now) };
}

// ───────── Packing one part ─────────

export interface PackPart { fgItemId: string; code: string; name: string; customer: string | null; boxSize: number | null; /** Never boxed yet: the size is the BOM's, not what was packed before. */ sizeFromBom?: boolean; lots: LooseLot[]; withQa: number }
/** A part's loose lots that can be packed (all but those QA holds; PDI samples the boxes afterwards), and its usual box, for the pack panel. `withQa` counts loose parts on hold. */
export async function packPart(fgItemId: string, db: Db = defaultDb): Promise<PackPart | null> {
  const [item, lots, sizes, customer, boxed] = await Promise.all([
    db.item.findFirst({ where: { id: fgItemId, category: "FG" }, select: { code: true, name: true } }), looseLots(db, fgItemId), boxSizes(db, fgItemId), usualCustomer(fgItemId, db), db.fgBox.findFirst({ where: { lot: { itemId: fgItemId } }, select: { id: true } }),
  ]);
  return item && { fgItemId, ...item, customer: customer?.name ?? null, boxSize: sizes.get(fgItemId) ?? null, sizeFromBom: !boxed, lots: lots.filter((l) => l.pdi !== "hold").map((l) => ({ lot: l.lot, bin: l.bin, free: l.free })), withQa: lots.reduce((a, l) => a + (l.pdi === "hold" ? l.free : 0), 0) };
}

/** What is now ready from a lot QA has just passed: loose parts to pack and boxes to send. */
export async function readyFromLot(lotNumber: string, db: Db = defaultDb) {
  const lot = await db.lot.findUnique({ where: { lotNumber: lotNumber.trim() }, select: { itemId: true, lotNumber: true, item: { select: { name: true } } } });
  if (!lot) return null;
  const [loose, boxes] = await Promise.all([looseLots(db, lot.itemId), db.fgBox.count({ where: { status: "IN_STOCK", lot: { lotNumber: lot.lotNumber } } })]);
  return { lotNumber: lot.lotNumber, name: lot.item.name, loose: loose.filter((l) => l.lot === lot.lotNumber && l.pdi === "ok").reduce((a, l) => a + l.free, 0), boxes };
}

// ───────── Every box ─────────

export const BOX_FILTERS = { all: "All", stock: "In the store", nopo: "For stock", qa: "Waiting for PDI", hold: "On hold", sent: "Sent" } as const;
export type BoxFilter = keyof typeof BOX_FILTERS;
export const BOXES_PAGE = 50;
const FILTER: Record<BoxFilter, Prisma.FgBoxWhereInput> = {
  all: {}, stock: { status: "IN_STOCK" }, nopo: { status: "IN_STOCK", demandLineId: null }, sent: { status: "DISPATCHED" },
  qa: { status: "IN_STOCK", lot: { pdiStatus: "PENDING" } }, hold: { status: "IN_STOCK", lot: { pdiStatus: "HOLD" } },
};
const boxInclude = {
  customer: { select: { name: true } }, location: { select: { code: true } }, dispatch: { select: { dcNumber: true, status: true, dispatchedAt: true } },
  lot: { select: { lotNumber: true, itemId: true, pdiStatus: true, pdiNote: true, item: { select: { code: true, name: true } } } },
  demandLine: { select: { id: true, dueDate: true, customerRef: true, customerPoId: true, customerPo: { select: { poNumber: true } } } },
} satisfies Prisma.FgBoxInclude;
export type BoxRow = Prisma.FgBoxGetPayload<{ include: typeof boxInclude }>;

/** Searches every box, by box, PO, part, customer, batch or lot; newest first, a page at a time. */
export async function findBoxes(input: { q?: string; filter: BoxFilter; page: number }, db: Db = defaultDb): Promise<{ rows: BoxRow[]; total: number }> {
  const has = input.q?.trim() && { contains: input.q.trim(), mode: "insensitive" as const };
  const where: Prisma.FgBoxWhereInput = { AND: [FILTER[input.filter], has ? { OR: [
    { boxCode: has }, { batchCode: has }, { customer: { name: has } }, { lot: { lotNumber: has } }, { lot: { item: { code: has } } }, { lot: { item: { name: has } } },
    { demandLine: { customerRef: has } }, { demandLine: { customerPo: { poNumber: has } } },
  ] } : {}] };
  const [rows, total] = await Promise.all([
    db.fgBox.findMany({ where, orderBy: [{ createdAt: "desc" }, { boxCode: "desc" }], skip: (input.page - 1) * BOXES_PAGE, take: BOXES_PAGE, include: boxInclude }), db.fgBox.count({ where }),
  ]);
  return { rows, total };
}
export const boxDetail = (boxCode: string, db: Db = defaultDb): Promise<BoxRow | null> => db.fgBox.findUnique({ where: { boxCode: boxCode.trim().toUpperCase() }, include: boxInclude });

/** Where a box stands, in words. */
export function boxState(b: Pick<BoxRow, "status" | "dispatch"> & { lot: { pdiStatus: string } }): { label: string; tone: "ok" | "info" | "warn" | "danger" | "neutral" } {
  if (b.status === "DISPATCHED") return { label: "Sent", tone: "neutral" };
  if (b.lot.pdiStatus === "HOLD") return { label: "On hold", tone: "danger" };
  if (b.lot.pdiStatus === "PENDING") return { label: "Waiting for PDI", tone: "warn" };
  return b.dispatch ? { label: "Being loaded", tone: "info" } : { label: "Ready to send", tone: "ok" };
}

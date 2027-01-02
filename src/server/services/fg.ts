import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { storeOfLocation } from "@/lib/stores";
import { DomainError, nextNumber } from "./inventory";
import { usePacking, type PackedLot } from "./lot-use";
import { buildLabel, type Label, type LabelFormat } from "./label";

type Db = PrismaClient;

export interface PackBoxesInput {
  lotNumber: string;
  binCode: string;
  customerId?: string; // needed only for stock, when the part has no usual customer
  demandLineId?: string | null; // the PO; none = for stock
  qtyPerBox: number;
  boxCount: number;
  userId?: string;
}
export interface PackLotsInput extends Omit<PackBoxesInput, "lotNumber" | "binCode" | "boxCount"> {
  lots: { lotNumber: string; binCode: string; boxes: number; partBox?: number }[]; // partBox: parts in one last, part-filled box
}

/** The production run that made an FG lot. Parts passed after assembly may have a lot of their own; it keeps the run's number. */
export const bookingOf = (lot: { id: string; supplierLotNo: string }) => ({ OR: [{ fgLotId: lot.id }, { bookingNumber: lot.supplierLotNo }] });

// Parts in a bin that are not yet inside a labelled box.
export async function unboxedQty(db: Pick<Db, "stockBalance" | "fgBox">, lotId: string, locationId: string) {
  const [bal, boxed] = await Promise.all([
    db.stockBalance.findUnique({ where: { lotId_locationId: { lotId, locationId } } }),
    db.fgBox.aggregate({ _sum: { qty: true }, where: { lotId, locationId, status: "IN_STOCK" } }),
  ]);
  return Number(bal?.qty ?? 0) - (boxed._sum.qty ?? 0);
}

/** The PO a box is for: an open order line for the part. Its customer is the box's customer. */
async function orderFor(db: Pick<Db, "demandLine">, demandLineId: string, fgItemId: string) {
  const line = await db.demandLine.findUnique({ where: { id: demandLineId }, include: { customer: true } });
  if (!line || line.type === "FORECAST") throw new DomainError("That order is no longer open. Refresh the page.", ["demandLineId"]);
  if (line.fgItemId !== fgItemId) throw new DomainError("That order is for a different part.", ["demandLineId"]);
  if (line.shippedQty >= line.qty) throw new DomainError("That order has been sent in full. Choose another PO, or For stock.", ["demandLineId"]);
  return line;
}

/** Who a part is made for: the customer of its latest order, else of its latest box. A box for stock is labelled for them. */
export async function usualCustomer(fgItemId: string, db: Pick<Db, "demandLine" | "fgBox"> = defaultDb): Promise<{ id: string; name: string } | null> {
  const select = { customer: { select: { id: true, name: true } } } as const;
  const order = await db.demandLine.findFirst({ where: { fgItemId, customer: { active: true } }, orderBy: { dueDate: "desc" }, select });
  return (order ?? await db.fgBox.findFirst({ where: { lot: { itemId: fgItemId }, customer: { active: true } }, orderBy: { createdAt: "desc" }, select }))?.customer ?? null;
}

/**
 * Packs loose parts of one finished good into labelled boxes, from one or more lots (a box never mixes lots, so it can be traced).
 * Only lots QA has passed can be packed. The boxes are for a customer PO, or with none, for stock. Stock stays on the lot; the boxes reserve it, and it only leaves when the
 * box is scanned onto a completed dispatch.
 */
export const packLots = async (input: PackLotsInput, db: Db = defaultDb) => (await packAndUse(input, db)).boxes;

/** The same, and what packing the boxes took out of the packing store. */
export const packAndUse = async ({ demandLineId, lots, ...rest }: PackLotsInput, db: Db = defaultDb) => packForOrders({ ...rest, packs: [{ demandLineId, lots }] }, db);

export interface PackForOrdersInput extends Omit<PackLotsInput, "lots" | "demandLineId"> { packs: Pick<PackLotsInput, "lots" | "demandLineId">[] }
/** Packs one part for several deliveries at once, all or nothing. Each box is for one of them, so a load can always be made up exactly. */
export async function packForOrders(input: PackForOrdersInput, db: Db = defaultDb) {
  if (!Number.isInteger(input.qtyPerBox) || input.qtyPerBox <= 0) throw new DomainError("Quantity per box must be a whole number above 0.", ["qtyPerBox"]);
  const picks = input.packs.flatMap((p) => p.lots.map((l) => ({ ...l, demandLineId: p.demandLineId || null }))).map((l) => ({ ...l, partBox: l.partBox ?? 0 })).filter((l) => l.boxes !== 0 || l.partBox !== 0);
  if (picks.some((l) => !Number.isInteger(l.boxes) || l.boxes < 0 || !Number.isInteger(l.partBox) || l.partBox < 0)) throw new DomainError("Boxes and parts must be whole numbers.");
  const count = picks.reduce((a, l) => a + l.boxes + (l.partBox > 0 ? 1 : 0), 0);
  if (count < 1 || count > 200) throw new DomainError("Number of boxes must be between 1 and 200.");
  if (picks.some((l) => l.partBox >= input.qtyPerBox)) throw new DomainError("A part-filled box holds fewer parts than a full one.");

  return db.$transaction(async (tx) => {
    const boxes = [], packed: PackedLot[] = [];
    const orders = new Map<string, Awaited<ReturnType<typeof orderFor>>>();
    let part: string | null = null, stockFor: string | undefined;
    for (const pick of picks) {
      // Held until the boxes are made, so QA can't stop the lot halfway through.
      await tx.$queryRaw`SELECT "id" FROM "Lot" WHERE "lotNumber" = ${pick.lotNumber.trim()} FOR SHARE`;
      const [lot, loc] = await Promise.all([
        tx.lot.findUnique({ where: { lotNumber: pick.lotNumber.trim() }, include: { item: true } }),
        tx.location.findFirst({ where: { code: pick.binCode.trim(), active: true } }),
      ]);
      if (!lot) throw new DomainError(`Unknown lot ${pick.lotNumber}.`);
      if (lot.item.category !== "FG") throw new DomainError(`${lot.lotNumber} is not a finished-goods lot.`);
      if (lot.qcStatus !== "APPROVED" && lot.qcStatus !== "DEVIATED") throw new DomainError(`Lot ${lot.lotNumber} is ${lot.qcStatus}.`);
      if (!loc) throw new DomainError(`Unknown bin ${pick.binCode}.`);
      if (loc.type === "ASSEMBLY" || storeOfLocation(loc) === "WIP") throw new DomainError(`The parts in ${loc.code} are still in the WIP store or at assembly. They can be packed once they are in the FG store.`);
      if (loc.type === "STAGING") throw new DomainError(`${lot.lotNumber} is still in staging. The store puts it in an FG bin first.`);
      if (lot.pdiStatus === "HOLD") throw new DomainError(`QA has put lot ${lot.lotNumber} on hold, so it can't be packed.`);
      // PDI comes after packing: QA samples the packed boxes and releases the lot (services/quality.ts decidePdiCheck).
      if (part !== null && part !== lot.itemId) throw new DomainError("Pack one part at a time.");
      part = lot.itemId;
      let order = pick.demandLineId ? orders.get(pick.demandLineId) ?? null : null;
      if ((pick.demandLineId && !order) || (!pick.demandLineId && !stockFor)) {
        if (pick.demandLineId) orders.set(pick.demandLineId, order = await orderFor(tx, pick.demandLineId, part));
        const id = order?.customerId ?? input.customerId ?? (await usualCustomer(part, tx))?.id;
        const customer = id ? await tx.customer.findUnique({ where: { id } }) : null;
        if (!customer || !customer.active) throw new DomainError("Choose an active customer.", ["customerId"]);
        if (!order) stockFor = customer.id;
      }
      const customerId = order?.customerId ?? stockFor!;

      // Two people packing the same lot take turns, so the same parts can't go into two boxes.
      await tx.$queryRaw`SELECT "id" FROM "StockBalance" WHERE "lotId" = ${lot.id} AND "locationId" = ${loc.id} FOR UPDATE`;
      const total = input.qtyPerBox * pick.boxes + pick.partBox, free = await unboxedQty(tx, lot.id, loc.id);
      if (total > free) throw new DomainError(`Only ${free} unboxed parts of ${lot.lotNumber} are in ${loc.code}; you asked for ${total}.`);

      // Label data comes from the production run that made the lot.
      const booking = await tx.productionBooking.findFirst({ where: bookingOf(lot), include: { machine: true } });
      const sizes = [...Array<number>(pick.boxes).fill(input.qtyPerBox), ...(pick.partBox > 0 ? [pick.partBox] : [])];
      packed.push({ fgItemId: lot.itemId, boxes: sizes, booking, ref: lot.lotNumber });
      for (const qty of sizes) {
        boxes.push(await tx.fgBox.create({
          data: {
            boxCode: await nextNumber(tx, "BX", "fgBox"),
            lotId: lot.id, customerId, locationId: loc.id, qty, demandLineId: order?.id,
            shift: booking?.shift, machineCode: booking?.machine.code,
            batchCode: booking?.bookingNumber ?? lot.supplierLotNo,
            producedDate: booking?.producedAt ?? lot.receivedAt,
          },
        }));
      }
    }
    return { boxes, packing: await usePacking(tx, packed, input.userId) };
  }, { timeout: 30_000 });
}

/** Full boxes from one lot. */
export async function packBoxes({ lotNumber, binCode, boxCount, ...rest }: PackBoxesInput, db: Db = defaultDb) {
  if (Number.isInteger(rest.qtyPerBox) && rest.qtyPerBox > 0 && (!Number.isInteger(boxCount) || boxCount < 1)) throw new DomainError("Number of boxes must be between 1 and 200.");
  return packLots({ ...rest, lots: [{ lotNumber, binCode, boxes: boxCount }] }, db);
}

/** Puts a box in stock on another PO of the same customer, or back to stock (`demandLineId` null). */
export async function moveBox(input: { boxCode: string; demandLineId: string | null }, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const box = await tx.fgBox.findUnique({ where: { boxCode: input.boxCode.trim().toUpperCase() }, include: { lot: { select: { itemId: true } } } });
    if (!box) throw new DomainError(`Unknown box ${input.boxCode}.`);
    if (input.demandLineId) {
      const order = await orderFor(tx, input.demandLineId, box.lot.itemId);
      if (order.customerId !== box.customerId) throw new DomainError(`${box.boxCode} is labelled for a different customer.`);
    }
    const { count } = await tx.fgBox.updateMany({ where: { id: box.id, status: "IN_STOCK" }, data: { demandLineId: input.demandLineId } });
    if (count !== 1) throw new DomainError(`${box.boxCode} has already been dispatched.`);
    return box;
  });
}

/** Gives a PO boxes that were packed for stock, oldest first. Boxes QA holds, or that are on a truck, are left out. */
export async function takeStockBoxes(input: { demandLineId: string; fgItemId: string; count: number }, db: Db = defaultDb) {
  if (!Number.isInteger(input.count) || input.count < 1) throw new DomainError("Enter how many boxes to use.", ["count"]);
  return db.$transaction(async (tx) => {
    const order = await orderFor(tx, input.demandLineId, input.fgItemId);
    const boxes = await tx.fgBox.findMany({
      where: { status: "IN_STOCK", demandLineId: null, dispatchId: null, customerId: order.customerId, lot: { itemId: input.fgItemId, pdiStatus: { not: "HOLD" } } },
      orderBy: [{ producedDate: "asc" }, { boxCode: "asc" }], take: input.count, select: { id: true },
    });
    const { count } = await tx.fgBox.updateMany({ where: { id: { in: boxes.map((b) => b.id) }, status: "IN_STOCK", demandLineId: null }, data: { demandLineId: order.id } });
    if (count < input.count) throw new DomainError(count === 0 ? "There are no boxes for stock left. Refresh the page." : `Only ${count} box${count === 1 ? " is" : "es are"} left for stock.`, ["count"]);
    return count;
  });
}

/** Gives boxes with no PO to the customer's open orders, due first. For data loaded in bulk; the same rule as migration 20261220240000. */
export const linkLoadedBoxes = (db: Pick<Db, "$executeRaw"> = defaultDb) => db.$executeRaw`
WITH need AS (
  SELECT "id", "customerId", "fgItemId",
    SUM("qty" - "shippedQty") OVER w - ("qty" - "shippedQty") AS "from", SUM("qty" - "shippedQty") OVER w AS "to"
  FROM "DemandLine" WHERE "type" IN ('FIRM', 'SPOT') AND "qty" > "shippedQty"
  WINDOW w AS (PARTITION BY "customerId", "fgItemId" ORDER BY "dueDate", "createdAt", "id")
), have AS (
  SELECT b."id", b."customerId", l."itemId",
    SUM(b."qty") OVER (PARTITION BY b."customerId", l."itemId"
      ORDER BY CASE l."pdiStatus" WHEN 'HOLD' THEN 2 WHEN 'PENDING' THEN 1 ELSE 0 END, b."producedDate", b."id") - b."qty" AS "start"
  FROM "FgBox" b JOIN "Lot" l ON l."id" = b."lotId" WHERE b."status" = 'IN_STOCK' AND b."demandLineId" IS NULL
)
UPDATE "FgBox" b SET "demandLineId" = need."id"
FROM have JOIN need ON need."customerId" = have."customerId" AND need."fgItemId" = have."itemId" AND have."start" >= need."from" AND have."start" < need."to"
WHERE b."id" = have."id"`;

// Everything needed to print a box's label, in the customer's label format.
export async function boxLabel(boxCode: string, db: Db = defaultDb): Promise<(Label & { boxCode: string; customerName: string }) | null> {
  const box = await db.fgBox.findUnique({
    where: { boxCode: boxCode.trim().toUpperCase() },
    include: { lot: { include: { item: true } }, customer: true },
  });
  if (!box) return null;
  const label = buildLabel({
    format: (box.customer.labelFormat === "OEM" ? "OEM" : "GENERIC") as LabelFormat,
    partNo: box.lot.item.code, partName: box.lot.item.name, batchCode: box.batchCode ?? box.lot.supplierLotNo,
    shift: box.shift ?? "-", machineCode: box.machineCode ?? "-", qty: box.qty,
    date: box.producedDate, boxCode: box.boxCode,
  });
  return { ...label, boxCode: box.boxCode, customerName: box.customer.name };
}

/**
 * How many of a part go in a box: the pack size on the item if it has one, else the size its recent boxes were mostly packed in
 * (a last, part-filled box doesn't count for more than the full ones).
 */
export async function boxSizeOf(itemId: string, db: Db = defaultDb): Promise<{ qty: number; from: "item" | "packed" } | null> {
  const item = await db.item.findUnique({ where: { id: itemId }, select: { packSize: true } });
  if (item?.packSize && Number(item.packSize) >= 1) return { qty: Math.round(Number(item.packSize)), from: "item" };
  const recent = await db.fgBox.findMany({ where: { lot: { itemId } }, orderBy: { createdAt: "desc" }, take: 20, select: { qty: true } });
  const times = new Map<number, number>();
  for (const b of recent) times.set(b.qty, (times.get(b.qty) ?? 0) + 1);
  const best = [...times].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
  return best ? { qty: best[0], from: "packed" } : null;
}

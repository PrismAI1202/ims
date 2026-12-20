import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { storeOfLocation } from "@/lib/stores";
import { DomainError, nextNumber } from "./inventory";
import { buildLabel, type Label, type LabelFormat } from "./label";

type Db = PrismaClient;

export interface PackBoxesInput {
  lotNumber: string;
  binCode: string;
  customerId: string;
  qtyPerBox: number;
  boxCount: number;
  userId?: string;
}

/** The production run that made an FG lot. Parts passed after assembly may have a lot of their own; it keeps the run's number. */
export const bookingOf = (lot: { id: string; supplierLotNo: string }) => ({ OR: [{ fgLotId: lot.id }, { bookingNumber: lot.supplierLotNo }] });

// Parts in a bin that are not yet inside a labelled box.
export async function unboxedQty(db: Db, lotId: string, locationId: string) {
  const [bal, boxed] = await Promise.all([
    db.stockBalance.findUnique({ where: { lotId_locationId: { lotId, locationId } } }),
    db.fgBox.aggregate({ _sum: { qty: true }, where: { lotId, locationId, status: "IN_STOCK" } }),
  ]);
  return Number(bal?.qty ?? 0) - (boxed._sum.qty ?? 0);
}

// Splits part of an FG lot into labelled boxes for one customer. Stock stays on the lot; the boxes
// reserve it, and it only leaves when the box is scanned onto a completed dispatch.
export async function packBoxes(input: PackBoxesInput, db: Db = defaultDb) {
  if (!Number.isInteger(input.qtyPerBox) || input.qtyPerBox <= 0) throw new DomainError("Quantity per box must be a whole number above 0.");
  if (!Number.isInteger(input.boxCount) || input.boxCount < 1 || input.boxCount > 200) throw new DomainError("Number of boxes must be between 1 and 200.");

  const [lot, loc, customer] = await Promise.all([
    db.lot.findUnique({ where: { lotNumber: input.lotNumber.trim() }, include: { item: true } }),
    db.location.findFirst({ where: { code: input.binCode.trim(), active: true } }),
    db.customer.findUnique({ where: { id: input.customerId } }),
  ]);
  if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
  if (lot.item.category !== "FG") throw new DomainError(`${lot.lotNumber} is not a finished-goods lot.`);
  if (lot.qcStatus !== "APPROVED") throw new DomainError(`Lot ${lot.lotNumber} is ${lot.qcStatus}.`);
  if (!loc) throw new DomainError(`Unknown bin ${input.binCode}.`);
  if (loc.type === "ASSEMBLY" || storeOfLocation(loc) === "WIP") throw new DomainError(`The parts in ${loc.code} are still in the WIP store or at assembly. They can be packed once they are in the FG store.`);
  if (loc.type === "STAGING") throw new DomainError(`${lot.lotNumber} is still in staging. The store puts it in an FG bin first.`);
  if (!customer || !customer.active) throw new DomainError("Choose an active customer.");

  const total = input.qtyPerBox * input.boxCount;
  const free = await unboxedQty(db, lot.id, loc.id);
  if (total > free) throw new DomainError(`Only ${free} unboxed parts of ${lot.lotNumber} are in ${loc.code}; you asked for ${total}.`);

  // Label data comes from the production run that made the lot.
  const booking = await db.productionBooking.findFirst({ where: bookingOf(lot), include: { machine: true } });

  return db.$transaction(async (tx) => {
    const boxes = [];
    for (let n = 0; n < input.boxCount; n++) {
      boxes.push(await tx.fgBox.create({
        data: {
          boxCode: await nextNumber(tx, "BX", "fgBox"),
          lotId: lot.id, customerId: customer.id, locationId: loc.id, qty: input.qtyPerBox,
          shift: booking?.shift, machineCode: booking?.machine.code,
          batchCode: booking?.bookingNumber ?? lot.supplierLotNo,
          producedDate: booking?.producedAt ?? lot.receivedAt,
        },
      }));
    }
    return boxes;
  });
}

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

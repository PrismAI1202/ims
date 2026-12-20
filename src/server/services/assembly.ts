import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { storeOfLocation } from "@/lib/stores";
import { DomainError, moveWithin, nextNumber, transferStock } from "./inventory";
import { defaultBin } from "./store-bins";
import type { QcUndo } from "./qc-edit";
import { actionOf, rejectParts } from "./rejects";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

// Moulded parts out for assembly. They stay in stock at a place of their own (a location of type ASSEMBLY), so the plan doesn't make or
// buy them again, and nothing can be packed or sent from there. QA checks them when they are assembled: good parts go to the FG store,
// passed and ready to pack; bad ones leave stock.

/** `refType` of the moves to assembly, and of what the check after it found. */
export const ASSEMBLY = "ASSEMBLY";
export const ASSEMBLY_QC = "ASSEMBLY_QC";
export const ASSEMBLY_BIN = "ASSEMBLY";

async function assemblyPlace(tx: Tx) {
  const place = await tx.location.findFirst({ where: { type: "ASSEMBLY" } });
  if (place) return place;
  const wh = await tx.warehouse.findFirst({ orderBy: { code: "asc" } });
  if (!wh) throw new DomainError("There is no warehouse set up.");
  return tx.location.create({ data: { code: ASSEMBLY_BIN, rack: ASSEMBLY_BIN, shelf: "-", bin: "-", type: "ASSEMBLY", warehouseId: wh.id } });
}

/** Sends moulded parts from a WIP bin to assembly. */
export async function sendForAssembly(input: { lotNumber: string; fromCode: string; qty: number; note?: string; userId?: string }, db: Db = defaultDb) {
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new DomainError("Quantity must be a whole number above 0.", ["qty"]);
  return db.$transaction(async (tx) => {
    const [lot, from] = await Promise.all([
      tx.lot.findUnique({ where: { lotNumber: input.lotNumber.trim() } }),
      tx.location.findFirst({ where: { code: input.fromCode.trim(), active: true } }),
    ]);
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    if (!from) throw new DomainError(`Unknown bin ${input.fromCode}.`);
    if (storeOfLocation(from) !== "WIP") throw new DomainError(`${from.code} isn't a WIP bin.`);
    if (lot.qcStatus !== "APPROVED" && lot.qcStatus !== "DEVIATED") throw new DomainError(`Lot ${lot.lotNumber} is ${lot.qcStatus.toLowerCase()} and can't go out.`);
    if (lot.pdiStatus === "HOLD") throw new DomainError(`QA has put lot ${lot.lotNumber} on hold, so it can't go to assembly.`);
    const [bal, boxed] = await Promise.all([
      tx.stockBalance.findUnique({ where: { lotId_locationId: { lotId: lot.id, locationId: from.id } } }),
      tx.fgBox.aggregate({ _sum: { qty: true }, where: { lotId: lot.id, locationId: from.id, status: "IN_STOCK" } }),
    ]);
    const free = Number(bal?.qty ?? 0) - (boxed._sum.qty ?? 0);
    if (input.qty > free + 1e-9) throw new DomainError(`Only ${Math.max(free, 0)} of ${lot.lotNumber} in ${from.code} can go out.`, ["qty"]);
    const place = await assemblyPlace(tx);
    await moveWithin(tx, lot.id, from.id, place.id, input.qty, { type: "TRANSFER", userId: input.userId, refType: ASSEMBLY });
    const note = input.note?.trim();
    if (note) {
      const last = await tx.stockTransaction.findFirst({ where: { lotId: lot.id, locationId: place.id, refType: ASSEMBLY }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
      if (last) await tx.stockTransaction.update({ where: { id: last.id }, data: { note } });
    }
  });
}

/** Parts sent by mistake go back to the WIP store as they were. */
export async function backToWip(input: { lotNumber: string; userId?: string }, db: Db = defaultDb) {
  const lotNumber = input.lotNumber.trim();
  const [bin, held] = await Promise.all([
    defaultBin(db, ["WIP"]),
    db.stockBalance.findFirst({ where: { lot: { lotNumber }, location: { type: "ASSEMBLY" }, qty: { gt: 0 } }, include: { location: true } }),
  ]);
  if (!held) throw new DomainError(`Nothing of lot ${lotNumber} is at assembly.`);
  if (!bin || storeOfLocation(bin) !== "WIP") throw new DomainError("The WIP store has no bins.");
  await transferStock({ lotNumber, fromCode: held.location.code, toCode: bin.code, qty: Number(held.qty), userId: input.userId }, db);
  return bin.code;
}

export interface AtAssembly { lotNumber: string; code: string; name: string; qty: number; since: Date; note: string | null; hold: boolean }

/** What is out for assembly, longest out first. */
export async function atAssembly(db: Db = defaultDb): Promise<AtAssembly[]> {
  const rows = await db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "ASSEMBLY" } }, include: { lot: { include: { item: true } } } });
  const sent = await db.stockTransaction.findMany({
    where: { lotId: { in: rows.map((r) => r.lotId) }, refType: ASSEMBLY, qty: { gt: 0 } }, orderBy: { createdAt: "desc" }, select: { lotId: true, createdAt: true, note: true },
  });
  return rows.map((r) => {
    const last = sent.find((s) => s.lotId === r.lotId);
    return { lotNumber: r.lot.lotNumber, code: r.lot.item.code, name: r.lot.item.name, qty: Number(r.qty), since: last?.createdAt ?? r.lot.receivedAt, note: last?.note ?? null, hold: r.lot.pdiStatus === "HOLD" };
  }).sort((a, b) => a.since.getTime() - b.since.getTime());
}

export interface AssemblyCheck {
  lotNumber: string; good: number; bad: number; reason?: string; toCode?: string; userId?: string;
  /** Final QC on the Quality screen: good parts go to staging for the store to count, label and bin into the FG store, bad parts are
   *  scrapped, but for the `badRegrind` of them that are reground, and the check is logged as a FINAL_QC report. */
  toStaging?: boolean; badRegrind?: number;
}

/**
 * QA's check after assembly, for all or part of what is out. This is the final inspection of the good parts, so they are released: when
 * the rest of the lot still waits for its own, the good parts take a lot number of their own (same production run, so tracing holds).
 */
export async function checkAssembly(input: AssemblyCheck, db: Db = defaultDb): Promise<{ lotNumber: string; bin: string | null; left: number; report?: string }> {
  const { good, bad } = input, reason = input.reason?.trim() ?? "";
  if (!Number.isInteger(good) || good < 0) throw new DomainError("Enter the good parts as a whole number.", ["good"]);
  if (!Number.isInteger(bad) || bad < 0) throw new DomainError("Enter the bad parts as a whole number.", ["bad"]);
  if (good + bad === 0) throw new DomainError("Enter how many are good and how many are bad.", ["good"]);
  if (bad > 0 && reason.length < 3) throw new DomainError("Say what is wrong with the bad parts.", ["reason"]);
  const regrind = input.badRegrind ?? 0;
  if (!Number.isInteger(regrind) || regrind < 0 || regrind > bad) throw new DomainError("Only the bad parts can be reground.", ["regrindLoose"]);
  const bin = good === 0 ? null
    : input.toStaging ? await db.location.findFirst({ where: { type: "STAGING", active: true }, orderBy: { code: "asc" } })
    : input.toCode?.trim() ? await db.location.findFirst({ where: { code: input.toCode.trim(), active: true } }) : await defaultBin(db, ["FG"]);
  if (good > 0 && input.toStaging && !bin) throw new DomainError("There is no staging area set up.");
  if (good > 0 && !input.toStaging && (!bin || storeOfLocation(bin) !== "FG")) throw new DomainError("Choose a bin in the FG store.", ["toCode"]);

  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUnique({ where: { lotNumber: input.lotNumber.trim() } });
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    if (lot.pdiStatus === "HOLD") throw new DomainError(`Lot ${lot.lotNumber} is on hold. Release it first.`);
    const held = await tx.stockBalance.findFirst({ where: { lotId: lot.id, location: { type: "ASSEMBLY" } } });
    const out = Number(held?.qty ?? 0);
    if (!held || good + bad > out) throw new DomainError(`Only ${out} of ${lot.lotNumber} ${out === 1 ? "is" : "are"} at assembly.`, ["good", "bad"]);

    const report = input.toStaging ? await nextNumber(tx, "QR", "qcInspection") : null;
    let rejectLotId: string | null = null;
    if (bad > 0 && report) {
      rejectLotId = await rejectParts(tx, { lot, from: [{ locationId: held.locationId, regrind, scrap: bad - regrind }], stage: "FINAL_QC", reason, report, refType: ASSEMBLY_QC, userId: input.userId });
    } else if (bad > 0) {
      const took = await tx.stockBalance.updateMany({ where: { id: held.id, qty: { gte: bad } }, data: { qty: { decrement: bad } } });
      if (took.count !== 1) throw new DomainError("These parts were just checked by someone else. Refresh the page.");
      await tx.stockTransaction.create({ data: { type: "SCRAP", lotId: lot.id, locationId: held.locationId, qty: -bad, refType: ASSEMBLY_QC, note: reason, userId: input.userId } });
    }

    let passed = lot;
    if (bin) {
      const others = await tx.stockBalance.aggregate({ where: { lotId: lot.id }, _sum: { qty: true } });
      const restWaits = Number(others._sum.qty ?? 0) > good;
      const checked = { pdiStatus: "RELEASED" as const, pdiNote: "Passed after assembly", pdiById: input.userId, pdiAt: new Date() };
      if (lot.pdiStatus === "PENDING" && restWaits) {
        const took = await tx.stockBalance.updateMany({ where: { id: held.id, qty: { gte: good } }, data: { qty: { decrement: good } } });
        if (took.count !== 1) throw new DomainError("These parts were just checked by someone else. Refresh the page.");
        passed = await tx.lot.create({
          data: {
            lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: lot.itemId, supplierLotNo: lot.supplierLotNo, receivedQty: good, receivedAt: lot.receivedAt,
            expiryDate: lot.expiryDate, qcStatus: lot.qcStatus, demandLineId: lot.demandLineId, ...checked,
          },
        });
        await tx.stockBalance.create({ data: { lotId: passed.id, locationId: bin.id, qty: good } });
        await tx.stockTransaction.createMany({ data: [
          { type: "TRANSFER", lotId: lot.id, locationId: held.locationId, qty: -good, refType: ASSEMBLY_QC, refId: passed.lotNumber, userId: input.userId },
          { type: "TRANSFER", lotId: passed.id, locationId: bin.id, qty: good, refType: ASSEMBLY_QC, refId: lot.lotNumber, userId: input.userId },
        ] });
      } else {
        await moveWithin(tx, lot.id, held.locationId, bin.id, good, { type: "TRANSFER", userId: input.userId, refType: ASSEMBLY_QC });
        if (lot.pdiStatus === "PENDING") await tx.lot.update({ where: { id: lot.id }, data: checked });
      }
    }
    if (report) {
      const undo: QcUndo = { sourceLotId: lot.id, fromLocationId: held.locationId, toLocationId: bin?.id ?? null, pdiStatus: lot.pdiStatus };
      await tx.qcInspection.create({ data: {
        lotId: passed.id, decision: good > 0 ? "APPROVED" : "REJECTED", stage: "FINAL_QC", reportNumber: report, undo: { ...undo }, passQty: good, failQty: bad,
        regrindQty: regrind, scrapQty: bad - regrind, rejectAction: actionOf(regrind, bad - regrind), rejectLotId, remarks: reason || null, inspectedById: input.userId,
      } });
    }
    return { lotNumber: passed.lotNumber, bin: bin?.code ?? null, left: out - good - bad, ...(report && { report }) };
  });
}

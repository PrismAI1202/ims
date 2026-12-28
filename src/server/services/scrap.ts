import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { round } from "./bom-math";
import { DomainError, nextNumber } from "./inventory";
import { bopsIn, regrindItemFor, takeOutBops, type BopsOut } from "./rejects";
import { defaultBin } from "./store-bins";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

export interface PendingScrap {
  bookingId: string; bookingNumber: string; producedAt: Date; part: string; itemId: string; machine: string;
  rejectParts: number; disposed: number; remaining: number; partWeightG: number;
  hasInserts: boolean; // bought-out parts are moulded in: they come out before regrind
}

// Bookings that still have rejected parts nobody has decided about.
export async function pendingScrap(db: Db = defaultDb): Promise<PendingScrap[]> {
  // Nearly every booking has rejects and nearly all are decided, so the database picks the open ones.
  const open = await db.$queryRaw<{ id: string }[]>`
    SELECT b."id" FROM "ProductionBooking" b LEFT JOIN "ScrapDisposition" s ON s."bookingId" = b."id" AND s."reopenedAt" IS NULL
    WHERE b."rejectParts" > 0 GROUP BY b."id" HAVING b."rejectParts" > COALESCE(SUM(s."parts"), 0)`;
  const bookings = await db.productionBooking.findMany({
    where: { id: { in: open.map((b) => b.id) } }, orderBy: { producedAt: "asc" },
    include: { machine: true, scrap: { where: { reopenedAt: null } }, bom: { include: { fgItem: true, lines: { include: { item: true } } } } },
  });
  return bookings
    .map((b) => {
      const disposed = b.scrap.reduce((s, x) => s + x.parts, 0);
      return {
        bookingId: b.id, bookingNumber: b.bookingNumber, producedAt: b.producedAt, part: b.bom.fgItem.code, itemId: b.bom.fgItemId, machine: b.machine.code,
        rejectParts: b.rejectParts, disposed, remaining: b.rejectParts - disposed, partWeightG: Number(b.bom.partWeightG),
        hasInserts: bopsIn(b.bom.lines, "FIRST_QC").length > 0,
      };
    })
    .filter((b) => b.remaining > 0);
}

export interface ApproveScrapInput {
  bookingId: string; parts: number; kind: "REGRIND" | "WASTE";
  regrindLocationCode?: string; note?: string; userId?: string;
  /** For regrind: how many of each bought-out part came out good. */ bopsOut?: BopsOut;
}

// QA's decision on rejected parts. Waste is just recorded (rejects never entered stock). Regrind turns the parts'
// weight into an approved in-house regrind lot, tagged with the booking so traceability can follow it back.
export async function approveScrap(input: ApproveScrapInput, db: Db = defaultDb) {
  return db.$transaction((tx) => approveScrapIn(tx, input));
}

/** The rejects of a booking split between regrind and scrap, in one go. What is left over stays waiting. */
export async function splitPressRejects(input: { bookingId: string; regrind: number; scrap: number; note?: string; bopsOut?: BopsOut; userId?: string }, db: Db = defaultDb) {
  const { regrind, scrap, bopsOut, ...rest } = input;
  if ([regrind, scrap].some((x) => !Number.isInteger(x) || x < 0) || regrind + scrap === 0) throw new DomainError("Enter how many parts go to regrind and how many to scrap, as whole numbers.", ["regrindLoose", "scrapLoose"]);
  return db.$transaction(async (tx) => {
    if (regrind > 0) await approveScrapIn(tx, { ...rest, parts: regrind, kind: "REGRIND", bopsOut });
    if (scrap > 0) await approveScrapIn(tx, { ...rest, parts: scrap, kind: "WASTE" });
    const b = await tx.productionBooking.findUniqueOrThrow({ where: { id: input.bookingId }, include: { scrap: { where: { reopenedAt: null } } } });
    return { left: b.rejectParts - b.scrap.reduce((a, x) => a + x.parts, 0) };
  });
}

async function approveScrapIn(tx: Tx, input: ApproveScrapInput) {
  if (!Number.isInteger(input.parts) || input.parts <= 0) throw new DomainError("Enter a whole number of parts above 0.");

  const booking = await tx.productionBooking.findUnique({
    where: { id: input.bookingId },
    include: { scrap: { where: { reopenedAt: null } }, planSlot: { select: { demandLineId: true } }, bom: { include: { lines: { include: { item: true } }, alternates: true } } },
  });
  if (!booking) throw new DomainError("Unknown production booking.");
  const remaining = booking.rejectParts - booking.scrap.reduce((s, x) => s + x.parts, 0);
  if (input.parts > remaining) throw new DomainError(`Only ${remaining} rejected part${remaining === 1 ? "" : "s"} left to decide on for ${booking.bookingNumber}.`);

  const weightKg = round((input.parts * Number(booking.bom.partWeightG)) / 1000, 3);

  if (input.kind === "WASTE") {
    return tx.scrapDisposition.create({
      data: { bookingId: booking.id, parts: input.parts, weightKg, kind: "WASTE", note: input.note, approvedById: input.userId },
    });
  }

  const reason = input.note?.trim() || "Moulding rejects reground";
  const taken = await takeOutBops(tx, {
    bops: bopsIn(booking.bom.lines, "FIRST_QC"), parts: input.parts, out: input.bopsOut, source: "FIRST_QC", run: booking.bookingNumber, report: booking.bookingNumber, reason,
    madeForId: booking.planSlot?.demandLineId, userId: input.userId,
  });
  const regrindItemId = await regrindItemFor(tx, booking.bom);
  const bin = input.regrindLocationCode
    ? await tx.location.findFirst({ where: { code: input.regrindLocationCode, active: true } })
    : await defaultBin(tx as Db, ["REGRIND"]);
  if (!bin) throw new DomainError("Regrind bin not found.");
  if (bin.type !== "STORAGE") throw new DomainError("Regrind must be stored in a storage bin.");

  const lot = await tx.lot.create({
    data: {
      lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: regrindItemId,
      supplierLotNo: booking.bookingNumber, receivedQty: weightKg, qcStatus: "APPROVED",
      // Rejects decided by QA at the press: first QC. The booking is the log; QA's note is the reason.
      returnSource: "FIRST_QC", returnReason: reason, reportRef: booking.bookingNumber,
    },
  });
  await tx.stockBalance.create({ data: { lotId: lot.id, locationId: bin.id, qty: weightKg } });
  await tx.stockTransaction.create({
    data: { type: "REGRIND_IN", lotId: lot.id, locationId: bin.id, qty: weightKg, refType: "SCRAP", refId: booking.bookingNumber, userId: input.userId },
  });
  return tx.scrapDisposition.create({
    data: { bookingId: booking.id, parts: input.parts, weightKg, kind: "REGRIND", regrindLotId: lot.id, note: input.note, approvedById: input.userId, bopsOut: { create: taken } },
  });
}

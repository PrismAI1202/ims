import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { PDIR_CHECKS, pdirResult, type PdirChecks } from "@/lib/pdir";
import { DomainError, nextNumber } from "./inventory";
import { parseBoxCode } from "./label";
import { pickBoxes } from "@/lib/pick-boxes";

type Db = PrismaClient;

// The pre-dispatch check (PDIR), between picking a load and putting it on the truck. The Dispatch Officer sends a load to QA; the app
// lists the oldest lots that cover it. QA checks a sample of each lot. Only boxes from passed lots can be loaded (scanBox and
// completeDispatch in dispatch.ts). A lot that fails goes on hold, and another one is sent in its place. A lot sent again gets a new
// row, so every decision stays on record; the newest row counts.

const CAN_SHIP = { pdiStatus: { notIn: ["PENDING", "HOLD"] } } satisfies Prisma.LotWhereInput;
const OLDEST = [{ createdAt: "asc" }, { id: "asc" }] satisfies Prisma.PdirLotOrderByWithRelationInput[];

/** Each lot's newest row for a load. */
const newest = <T extends { lotId: string }>(rows: T[]) => new Map(rows.map((r) => [r.lotId, r]));

/** Why a box of this lot can't go on the truck yet, or null when QA has passed the lot for this load. */
export async function pdirBlock(db: Pick<Db, "pdirLot">, d: { id: string; pdirRequired: boolean }, lot: { id: string; lotNumber: string }): Promise<string | null> {
  if (!d.pdirRequired) return null;
  const row = await db.pdirLot.findFirst({ where: { lotId: lot.id, pdir: { dispatchId: d.id } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  if (row?.status === "PASSED") return null;
  if (row?.status === "PENDING") return `QA is still checking lot ${lot.lotNumber} for this load.`;
  return row ? `Lot ${lot.lotNumber} failed QA's check for this load.` : `QA hasn't checked lot ${lot.lotNumber} for this load. Send the lot to QA first.`;
}

async function lineCover(db: Pick<Db, "dispatch" | "fgBox" | "pdirLot">, dispatchId: string) {
  const d = await db.dispatch.findUnique({ where: { id: dispatchId }, include: { customer: true, lines: { include: { item: true } }, pdir: { include: { lots: { orderBy: OLDEST, include: { lot: true } } } } } });
  if (!d) throw new DomainError("Unknown dispatch.");
  // Boxes that could go on this load, those already on it first, then the oldest.
  const boxes = await db.fgBox.findMany({
    where: { status: "IN_STOCK", customerId: d.customerId, lot: { itemId: { in: d.lines.map((l) => l.itemId) }, ...CAN_SHIP }, OR: [{ dispatchId: null }, { dispatchId: d.id }] },
    orderBy: [{ producedDate: "asc" }, { boxCode: "asc" }], include: { lot: { select: { itemId: true, lotNumber: true } }, location: { select: { code: true } } },
  });
  boxes.sort((a, b) => Number(!a.dispatchId) - Number(!b.dispatchId));
  const rows = newest(d.pdir?.lots ?? []), inLot = new Map<string, number>();
  for (const b of boxes) inLot.set(b.lotId, (inLot.get(b.lotId) ?? 0) + b.qty);
  const lines = d.lines.map((l) => {
    const covered = [...rows.values()].filter((r) => r.lot.itemId === l.itemId && r.status !== "FAILED").reduce((a, r) => a + Math.min(r.qty, inLot.get(r.lotId) ?? 0), 0);
    return { itemId: l.itemId, code: l.item.code, name: l.item.name, qty: l.qty, need: Math.max(0, l.qty - covered) };
  });
  return { d, boxes, rows, lines };
}

export interface BoxesToLoad { rows: { code: string; bin: string; lotNumber: string; boxes: string[]; qty: number }[]; short: { code: string; qty: number }[] }
/** Which boxes to fetch for a load and from which bin: the oldest that may go on it and make up what is still to load, bin by bin. */
export async function boxesToLoad(dispatchId: string, db: Db = defaultDb): Promise<BoxesToLoad> {
  const { d, boxes, rows: checks } = await lineCover(db, dispatchId);
  const rows = new Map<string, BoxesToLoad["rows"][number]>(), short: BoxesToLoad["short"] = [];
  for (const l of d.lines) {
    const mine = boxes.filter((b) => b.lot.itemId === l.itemId);
    const want = l.qty - mine.reduce((a, b) => a + (b.dispatchId ? b.qty : 0), 0);
    if (want <= 0) continue;
    const { picks, left } = pickBoxes(mine.filter((b) => !b.dispatchId && (!d.pdirRequired || checks.get(b.lotId)?.status === "PASSED")), want);
    for (const b of picks) {
      const key = `${l.itemId}|${b.location.code}|${b.lotId}`, r = rows.get(key) ?? { code: l.item.code, bin: b.location.code, lotNumber: b.lot.lotNumber, boxes: [], qty: 0 };
      r.boxes.push(b.boxCode); r.qty += b.qty; rows.set(key, r);
    }
    if (left > 0) short.push({ code: l.item.code, qty: left });
  }
  return { rows: [...rows.values()].sort((a, b) => a.bin.localeCompare(b.bin) || a.code.localeCompare(b.code)), short };
}

export interface PdirRequest { number: string; dcNumber: string; customer: string; lots: { lotNumber: string; qty: number }[]; short: { code: string; qty: number }[] }

/**
 * Sends a load to QA: for what no lot covers yet, the oldest boxes QA has already released, lot by lot. With `scan`, the lot of that
 * box instead, when the boxes laid out come from another lot than the app suggests.
 */
export async function requestPdir(input: { dispatchId: string; scan?: string; userId?: string }, db: Db = defaultDb): Promise<PdirRequest> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Dispatch" WHERE "id" = ${input.dispatchId} FOR UPDATE`; // two people sending it take turns
    const { d, boxes, rows, lines } = await lineCover(tx, input.dispatchId);
    if (d.status !== "LOADING") throw new DomainError(`${d.dcNumber} is ${d.status.toLowerCase()} and can't be sent to QA.`);

    const add = new Map<string, { lotNumber: string; qty: number }>(), short: PdirRequest["short"] = [];
    if (input.scan?.trim()) {
      const code = parseBoxCode(input.scan), box = boxes.find((b) => b.boxCode === code);
      if (!box) throw new DomainError(`${code ?? input.scan} can't go on this load. Scan a box in stock for ${d.customer.name}, of a part on the pick list, from a lot QA has released.`, ["scan"]);
      const row = rows.get(box.lotId);
      if (row?.status === "PENDING") throw new DomainError(`Lot ${box.lot.lotNumber} is already with QA.`, ["scan"]);
      if (row?.status === "PASSED") throw new DomainError(`QA has already passed lot ${box.lot.lotNumber}. You can load it.`, ["scan"]);
      const line = lines.find((l) => l.itemId === box.lot.itemId)!;
      add.set(box.lotId, { lotNumber: box.lot.lotNumber, qty: Math.min(line.need || line.qty, boxes.filter((b) => b.lotId === box.lotId).reduce((a, b) => a + b.qty, 0)) });
    } else {
      for (const l of lines) {
        let left = l.need;
        for (const b of boxes) {
          const row = rows.get(b.lotId);
          if (b.lot.itemId !== l.itemId || (row && row.status !== "FAILED") || b.qty > left) continue;
          const lot = add.get(b.lotId) ?? { lotNumber: b.lot.lotNumber, qty: 0 };
          lot.qty += b.qty; left -= b.qty; add.set(b.lotId, lot);
        }
        if (left > 0) short.push({ code: l.code, qty: left });
      }
      if (add.size === 0) throw new DomainError(short.length ? `No more packed boxes are ready for ${short.map((s) => s.code).join(", ")}. Pack them first.` : "Every lot for this load is already with QA or passed.");
    }

    const pdir = d.pdir ?? await tx.pdir.create({ data: { number: await nextNumber(tx, "PDIR", "pdir"), dispatchId: d.id } });
    await tx.pdirLot.createMany({ data: [...add].map(([lotId, l]) => ({ pdirId: pdir.id, lotId, qty: l.qty, requestedById: input.userId })) });
    if (!d.pdirRequired) await tx.dispatch.update({ where: { id: d.id }, data: { pdirRequired: true } });
    return { number: pdir.number, dcNumber: d.dcNumber, customer: d.customer.name, lots: [...add.values()], short };
  });
}

export interface PdirDecision { id: string; sampleQty: number; checks: PdirChecks; remarks?: string; userId?: string }

/** QA's answer for one lot of a load. All checks OK passes it; anything else fails it and puts the lot on hold. */
export async function decidePdir(input: PdirDecision, db: Db = defaultDb) {
  const result = pdirResult(input.checks.answers), sizes = input.checks.sizes.trim(), remarks = input.remarks?.trim() || null;
  if (!result) throw new DomainError("Answer every check.");
  if (!sizes) throw new DomainError("Write the sizes you measured.", ["sizes"]);
  if (result === "FAILED" && !remarks) throw new DomainError("Say what is wrong with the lot.", ["remarks"]);
  return db.$transaction(async (tx) => {
    const row = await tx.pdirLot.findUnique({ where: { id: input.id }, include: { lot: { include: { item: true } }, pdir: { include: { dispatch: { include: { customer: true } } } } } });
    if (!row) throw new DomainError("That check no longer exists. Refresh the page.");
    const d = row.pdir.dispatch;
    if (!Number.isInteger(input.sampleQty) || input.sampleQty < 1 || input.sampleQty > row.qty) throw new DomainError(`Parts checked must be between 1 and ${row.qty}.`, ["sampleQty"]);
    if (d.status !== "LOADING") throw new DomainError(`${d.dcNumber} is ${d.status.toLowerCase()}, so it doesn't need this check.`);
    if (result === "PASSED" && (row.lot.pdiStatus === "HOLD" || row.lot.pdiStatus === "PENDING")) throw new DomainError(`Lot ${row.lot.lotNumber} isn't released. Release it under PDI first.`);
    const { count } = await tx.pdirLot.updateMany({
      where: { id: row.id, status: "PENDING" },
      data: { status: result, sampleQty: input.sampleQty, checks: { answers: input.checks.answers, sizes }, remarks, decidedById: input.userId, decidedAt: new Date() },
    });
    if (count !== 1) throw new DomainError("Someone else has just decided this lot. Refresh the page.");
    // Boxes of the lot may already be on another truck being loaded: that load can't leave with them (completeDispatch).
    if (result === "FAILED") await tx.lot.update({ where: { id: row.lotId }, data: { pdiStatus: "HOLD", pdiNote: `Failed the check before loading ${d.dcNumber}: ${remarks}`, pdiById: input.userId, pdiAt: new Date() } });
    const waiting = await tx.pdirLot.count({ where: { pdirId: row.pdirId, status: "PENDING" } });
    return { result, dispatchId: d.id, dcNumber: d.dcNumber, customer: d.customer.name, lotNumber: row.lot.lotNumber, part: row.lot.item.name, remarks, waiting };
  });
}

// ───────── What the screens show ─────────

export interface LoadCheck {
  number: string | null;
  lots: { id: string; lotNumber: string; code: string; name: string; qty: number; boxes: number; bins: string[]; status: "PENDING" | "PASSED" | "FAILED"; remarks: string | null }[];
  toSend: { code: string; qty: number }[]; // parts of the load no lot covers yet
}
/** A load's check, for the dispatch screen: each lot and how it stands, and what still has to go to QA. */
export async function loadCheck(dispatchId: string, db: Db = defaultDb): Promise<LoadCheck> {
  const { d, boxes, rows, lines } = await lineCover(db, dispatchId);
  return {
    number: d.pdir?.number ?? null,
    lots: [...rows.values()].map((r) => {
      const mine = boxes.filter((b) => b.lotId === r.lotId), line = lines.find((l) => l.itemId === r.lot.itemId);
      return { id: r.id, lotNumber: r.lot.lotNumber, code: line?.code ?? "", name: line?.name ?? "", qty: r.qty, boxes: mine.length, bins: [...new Set(mine.map((b) => b.location.code))], status: r.status, remarks: r.remarks };
    }),
    toSend: lines.filter((l) => l.need > 0).map((l) => ({ code: l.code, qty: l.need })),
  };
}

const rowInclude = {
  lot: { select: { lotNumber: true, pdiAt: true, pdiNote: true, item: { select: { code: true, name: true } } } },
  pdir: { select: { number: true, dispatch: { select: { id: true, dcNumber: true, vehicleNumber: true, customer: { select: { name: true } } } } } },
} satisfies Prisma.PdirLotInclude;
export type PdirRow = Prisma.PdirLotGetPayload<{ include: typeof rowInclude }>;

const WAITING = { status: "PENDING", pdir: { dispatch: { status: "LOADING" } } } satisfies Prisma.PdirLotWhereInput;
export const pdirWaiting = (db: Db = defaultDb) => db.pdirLot.count({ where: WAITING });

/** Lots of loads waiting for QA, the longest waiting first, and what was decided in the last week. */
export async function pdirQueue(db: Db = defaultDb, now = new Date()): Promise<{ waiting: PdirRow[]; decided: PdirRow[] }> {
  const [waiting, decided] = await Promise.all([
    db.pdirLot.findMany({ where: WAITING, orderBy: OLDEST, include: rowInclude }),
    db.pdirLot.findMany({ where: { decidedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }, orderBy: { decidedAt: "desc" }, take: 30, include: rowInclude }),
  ]);
  return { waiting, decided };
}

/** The printable report of a load: every lot decided, with who checked it. */
export async function pdirReport(dispatchId: string, db: Db = defaultDb) {
  const pdir = await db.pdir.findUnique({
    where: { dispatchId }, include: { dispatch: { include: { customer: true } }, lots: { orderBy: OLDEST, include: { lot: { include: { item: true, boxes: { where: { dispatchId }, select: { demandLine: { select: { customerRef: true, customerPo: { select: { poNumber: true } } } } } } } } } } },
  });
  if (!pdir) return null;
  const users = await db.user.findMany({ where: { id: { in: pdir.lots.flatMap((l) => l.decidedById ?? []) } }, select: { id: true, name: true } });
  return { ...pdir, checkedBy: new Map(users.map((u) => [u.id, u.name])), checkCount: PDIR_CHECKS.length };
}

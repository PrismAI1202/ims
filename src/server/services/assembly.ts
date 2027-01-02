import type { CheckAnswer } from "@/lib/qc-checks";
import type { Stuck } from "@/lib/bop-recovery";
import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { storeOfLocation } from "@/lib/stores";
import { DomainError, moveWithin, nextNumber } from "./inventory";
import { defaultBin } from "./store-bins";
import type { QcUndo } from "./qc-edit";
import { actionOf, checkDeviation, decisionOf, rejectParts, type BopsOut, type Deviation } from "./rejects";
import { spreadOverLots } from "./stores";
import { joinPacksIn } from "./packs";
import { checkHolds, presetStamp, type PresetUsed } from "./qc-presets";
import { assemblyPartsOf, assemblyRuns, passedAfterAssembly } from "./assembly-parts";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

// Moulded parts out for assembly. They stay in stock at a place of their own (a location of type ASSEMBLY), so the plan doesn't make or
// buy them again, and nothing can be packed or sent from there. Someone says when they are assembled (`finishAssembly`, all or part of a
// lot: StockBalance.assembledQty), and only then does QA see them. QA checks them: good parts stay there, passed,
// for the store to put away in WIP or move to FG (`leaveAssembly`); bad ones leave stock.

/** `refType` of the moves to assembly, and of what the check after it found. */
export const ASSEMBLY = "ASSEMBLY";
export const ASSEMBLY_QC = "ASSEMBLY_QC";
/** Taken back from assembly, into WIP or (passed) FG. */
export const ASSEMBLY_OUT = "ASSEMBLY_OUT";
export const ASSEMBLY_BIN = "ASSEMBLY";

async function assemblyPlace(tx: Tx) {
  const place = await tx.location.findFirst({ where: { type: "ASSEMBLY" } });
  if (place) return place;
  const wh = await tx.warehouse.findFirst({ orderBy: { code: "asc" } });
  if (!wh) throw new DomainError("There is no warehouse set up.");
  return tx.location.create({ data: { code: ASSEMBLY_BIN, rack: ASSEMBLY_BIN, shelf: "-", bin: "-", type: "ASSEMBLY", warehouseId: wh.id } });
}

/** Sends moulded parts from a WIP bin to assembly: only parts whose BOM adds something there, and that QA hasn't passed after it already. */
export async function sendForAssembly(input: { lotNumber?: string; lotNumbers?: string[]; fromCode: string; qty: number; note?: string; userId?: string }, db: Db = defaultDb) {
  if (!Number.isInteger(input.qty) || input.qty <= 0) throw new DomainError("Quantity must be a whole number above 0.", ["qty"]);
  const from = await db.location.findFirst({ where: { code: input.fromCode.trim(), active: true } });
  if (!from) throw new DomainError(`Unknown bin ${input.fromCode}.`);
  if (storeOfLocation(from) !== "WIP") throw new DomainError(`${from.code} isn't a WIP bin.`);
  // Packs of one lot go together, each up to what of it is loose in the bin.
  const picks = await spreadOverLots(db, input.lotNumbers?.length ? input.lotNumbers : [input.lotNumber ?? ""], from.id, input.qty);
  return db.$transaction(async (tx) => {
    const place = await assemblyPlace(tx);
    for (const p of picks) {
      const lot = await tx.lot.findUnique({ where: { lotNumber: p.lotNumber } });
      if (!lot) throw new DomainError(`Unknown lot ${p.lotNumber}.`);
      if (lot.qcStatus !== "APPROVED" && lot.qcStatus !== "DEVIATED") throw new DomainError(`Lot ${lot.lotNumber} is ${lot.qcStatus.toLowerCase()} and can't go out.`);
      if (lot.pdiStatus === "HOLD") throw new DomainError(`QA has put lot ${lot.lotNumber} on hold, so it can't go to assembly.`);
      if (!(await assemblyPartsOf([lot.itemId], tx)).size) throw new DomainError(`Nothing is added to lot ${lot.lotNumber} at assembly, by its BOM. Send it to FG.`);
      if ((await passedAfterAssembly([lot.id], tx)).size) throw new DomainError(`Lot ${lot.lotNumber} is assembled already, and QA has passed it. Send it to FG.`);
      await moveWithin(tx, lot.id, from.id, place.id, p.qty, { type: "TRANSFER", userId: input.userId, refType: ASSEMBLY });
      const note = input.note?.trim();
      if (note) {
        const last = await tx.stockTransaction.findFirst({ where: { lotId: lot.id, locationId: place.id, refType: ASSEMBLY }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
        if (last) await tx.stockTransaction.update({ where: { id: last.id }, data: { note } });
      }
    }
  });
}

export interface AtAssembly {
  itemId: string; /** The production booking it was made on. */ madeOn: string;
  lotNumber: string; code: string; name: string; qty: number; since: Date; note: string | null; hold: boolean;
  /** How many of them are assembled, and so with QA; the rest are still being worked on. */
  assembled: number; assembledAt: Date | null;
  /** QA passed these parts at Final QC; they wait for the store to put them away in WIP or move them to FG. */
  passed: boolean;
  /** Count & label packs: the lot they were split from, and their order in it. */
  parent: string | null; packNo: number | null;
}

/** What is out for assembly, longest out first. */
export async function atAssembly(db: Db | Tx = defaultDb): Promise<AtAssembly[]> {
  const rows = await db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "ASSEMBLY" } }, include: { lot: { include: { item: true, parentLot: { select: { lotNumber: true } } } } } });
  const ids = rows.map((r) => r.lotId);
  const [sent, checks] = await Promise.all([
    db.stockTransaction.findMany({ where: { lotId: { in: ids }, refType: ASSEMBLY, qty: { gt: 0 } }, orderBy: { createdAt: "desc" }, select: { lotId: true, createdAt: true, note: true } }),
    db.qcInspection.findMany({ where: { lotId: { in: ids }, stage: "FINAL_QC", reopenedAt: null, passQty: { gt: 0 } }, orderBy: { inspectedAt: "desc" }, select: { lotId: true, inspectedAt: true } }),
  ]);
  return rows.map((r) => {
    const last = sent.find((s) => s.lotId === r.lotId);
    const check = checks.find((c) => c.lotId === r.lotId);
    return {
      itemId: r.lot.itemId, madeOn: r.lot.supplierLotNo, lotNumber: r.lot.lotNumber, code: r.lot.item.code, name: r.lot.item.name, qty: Number(r.qty), since: last?.createdAt ?? r.lot.receivedAt, note: last?.note ?? null,
      hold: r.lot.pdiStatus === "HOLD", assembled: Math.min(Number(r.assembledQty), Number(r.qty)), assembledAt: r.assembledAt, passed: !!check && (!last || check.inspectedAt >= last.createdAt),
      parent: r.lot.parentLot?.lotNumber ?? null, packNo: r.lot.packNo,
    };
  }).sort((a, b) => a.since.getTime() - b.since.getTime());
}

/**
 * The parts are assembled: QA can check them now. All that is left of the lot (or its packs) unless `qty` says fewer. Returns how many.
 * Only as many as the store has given the BOM's assembly parts for, on an issue slip.
 */
export async function finishAssembly(input: { lotNumbers: string[]; qty?: number; userId?: string }, db: Db = defaultDb): Promise<number> {
  const names = [...new Set(input.lotNumbers.map((l) => l.trim()).filter(Boolean))];
  if (names.length === 0) throw new DomainError("Pick a lot at assembly.");
  if (input.qty !== undefined && (!Number.isInteger(input.qty) || input.qty <= 0)) throw new DomainError("Enter how many parts are assembled, as a whole number.", ["qty"]);
  return db.$transaction(async (tx) => {
    const all = await atAssembly(tx), out = all.filter((r) => names.includes(r.lotNumber) && !r.passed).sort((a, b) => (a.packNo ?? 0) - (b.packNo ?? 0));
    const left = r3(out.reduce((a, r) => a + r.qty - r.assembled, 0)), qty = input.qty ?? left;
    if (left <= 0) throw new DomainError("These parts are already marked as assembled, or are no longer at assembly. Refresh the page.");
    if (qty > left) throw new DomainError(`Only ${left} parts are still being assembled.`, ["qty"]);
    for (const run of await assemblyRuns(tx, all)) {
      if (!run.lots.some((l) => l.packs.some((p) => names.includes(p))) || qty <= run.canFinish) continue;
      const short = run.parts.filter((p) => p.have + 1e-6 < qty * p.part.perPart), open = run.slips.filter((s) => s.status !== "ISSUED").map((s) => s.number);
      const what = `The store hasn't given production enough ${short.map((p) => p.part.name).join(" and ")} for ${qty} parts${run.canFinish > 0 ? `, only for ${run.canFinish}` : ""}.`;
      throw new DomainError(`${what} ${run.stage === "ask" ? "Request the rest first." : `${open.join(", ")} is waiting for the store.`}`, ["qty"]);
    }
    let need = qty;
    for (const r of out) {
      const take = Math.min(need, r.qty - r.assembled);
      if (take <= 1e-9) continue;
      await tx.stockBalance.updateMany({ where: { lot: { lotNumber: r.lotNumber }, location: { type: "ASSEMBLY" } }, data: { assembledQty: { increment: take }, assembledAt: new Date(), assembledById: input.userId } });
      need -= take;
    }
    return qty;
  });
}

/** Marked as assembled by mistake: the parts QA hasn't checked yet are being assembled again. */
export async function undoFinish(lotNumbers: string[], db: Db = defaultDb): Promise<void> {
  await db.$transaction(async (tx) => {
    const out = (await atAssembly(tx)).filter((r) => lotNumbers.includes(r.lotNumber) && !r.passed && r.assembled > 0);
    if (out.length === 0) throw new DomainError("QA has already checked these parts, or they have moved. Refresh the page.");
    await tx.stockBalance.updateMany({ where: { lot: { lotNumber: { in: out.map((r) => r.lotNumber) } }, location: { type: "ASSEMBLY" } }, data: { assembledQty: 0, assembledAt: null, assembledById: null } });
  });
}

/** Parts sent by mistake go back to the WIP store as they were. */
export async function backToWip(input: { lotNumber: string; userId?: string }, db: Db = defaultDb) {
  return leaveAssembly({ lotNumbers: [input.lotNumber], userId: input.userId }, db);
}

/**
 * Takes whole lots (or the packs of one lot) back from assembly: into a WIP bin at any time (sent by mistake, or kept in WIP once QA
 * passed them), or into an FG bin once QA passed them at Final QC. No bin given = the WIP store's usual bin.
 */
export async function leaveAssembly(
  input: { lotNumbers: string[]; toCode?: string; qty?: number; /** Several places at once, e.g. part to FG and the rest to WIP. */ to?: { code?: string; qty?: number }[]; userId?: string },
  db: Db = defaultDb,
) {
  const names = [...new Set(input.lotNumbers.map((l) => l.trim()).filter(Boolean))];
  if (names.length === 0) throw new DomainError("Pick a lot at assembly.");
  const asked = (input.to?.length ? input.to : [{ code: input.toCode, qty: input.qty }]).filter((m) => m.qty === undefined || m.qty > 0);
  if (asked.length === 0) throw new DomainError("Enter how many parts go where.", ["qty"]);
  for (const m of asked) if (m.qty !== undefined && !Number.isInteger(m.qty)) throw new DomainError("Quantities are whole parts.", ["qty"]);
  const out = (await atAssembly(db)).filter((r) => names.includes(r.lotNumber));
  for (const name of names) if (!out.some((r) => r.lotNumber === name)) throw new DomainError(`Nothing of lot ${name} is at assembly.`);
  const total = out.reduce((a, r) => a + r.qty, 0);
  const moves: { to: { id: string; code: string }; qty: number }[] = [];
  let left = total;
  for (const m of asked) {
    const to = m.code?.trim() ? await db.location.findFirst({ where: { code: m.code.trim(), active: true } }) : await defaultBin(db, ["WIP"]);
    if (!to) throw new DomainError(m.code?.trim() ? `Unknown bin ${m.code}.` : "The WIP store has no bins.", ["toCode"]);
    const store = storeOfLocation(to);
    if (store !== "WIP" && store !== "FG") throw new DomainError(`${to.code} isn't a WIP or FG bin.`, ["toCode"]);
    if (store === "FG") {
      const waiting = out.find((r) => !r.passed);
      if (waiting) throw new DomainError(`QA hasn't checked lot ${waiting.lotNumber} after assembly yet, so it can't go to FG.`, ["toCode"]);
      const held = out.find((r) => r.hold);
      if (held) throw new DomainError(`QA has put lot ${held.lotNumber} on hold.`, ["toCode"]);
    }
    const qty = m.qty ?? left;
    if (qty > left + 1e-9) throw new DomainError(`Only ${total} parts are at assembly.`, ["qty"]);
    left -= qty;
    if (qty > 0) moves.push({ to, qty });
  }
  await db.$transaction(async (tx) => {
    // Packs in their order, so a part-move takes the first packs first.
    const held = (await tx.stockBalance.findMany({ where: { lot: { lotNumber: { in: names } }, location: { type: "ASSEMBLY" }, qty: { gt: 0 } }, include: { lot: { select: { packNo: true } } } }))
      .sort((a, b) => (a.lot.packNo ?? 0) - (b.lot.packNo ?? 0)).map((h) => ({ ...h, free: Number(h.qty) }));
    for (const m of moves) {
      let need = m.qty;
      for (const h of held) {
        if (need <= 1e-9) break;
        const take = Math.min(h.free, need);
        if (take <= 1e-9) continue;
        await moveWithin(tx, h.lotId, h.locationId, m.to.id, take, { type: "TRANSFER", userId: input.userId, refType: ASSEMBLY_OUT });
        h.free -= take; need -= take;
      }
    }
  });
  return moves.map((m) => `${m.qty} in ${m.to.code}`).join(" and ");
}

export interface AssemblyCheck extends Deviation {
  lotNumber: string; /** All that passed, those on deviation too (only with `finalQc`). */ good: number; bad: number; reason?: string; toCode?: string; userId?: string;
  /** Final QC on the Quality screen: good parts stay at assembly, passed, for the store to put away in WIP or move to FG (the WIP
   *  Release section, `leaveAssembly`); bad parts are scrapped, but for the `badRegrind` of them that are reground, and the check is
   *  logged as a FINAL_QC report. */
  finalQc?: boolean; badRegrind?: number;
  /** Final QC: the checklist as answered, and the QC preset it came from. */ checks?: CheckAnswer[]; preset?: PresetUsed | null;
  /** Of the parts to regrind: how many of each bought-out part came out good (services/rejects.ts). */ bopsOut?: BopsOut;
  /** What couldn't be taken out, and of how many parts: those are scrapped instead. */ stuck?: Stuck;
}

/**
 * QA's check after assembly, for all or part of what is out. This is the final inspection of the good parts, so they are released: when
 * the rest of the lot still waits for its own, the good parts take a lot number of their own (same production run, so tracing holds).
 */
export async function checkAssembly(input: AssemblyCheck, db: Db = defaultDb): Promise<{ lotNumber: string; bin: string | null; left: number; report?: string; /** How the bad parts were split in the end. */ regrind?: number; scrap?: number }> {
  const { good, bad } = input, reason = input.reason?.trim() ?? "";
  if (!Number.isInteger(good) || good < 0) throw new DomainError("Enter the good parts as a whole number.", ["good"]);
  if (!Number.isInteger(bad) || bad < 0) throw new DomainError("Enter the bad parts as a whole number.", ["bad"]);
  if (good + bad === 0) throw new DomainError("Enter how many are good and how many are bad.", ["good"]);
  if (bad > 0 && reason.length < 3) throw new DomainError("Say what is wrong with the bad parts.", ["reason"]);
  const regrind = input.badRegrind ?? 0, dev = checkDeviation(input.finalQc ? input : {}, good + bad, bad);
  if (!Number.isInteger(regrind) || regrind < 0 || regrind > bad) throw new DomainError("Only the bad parts can be reground.", ["regrindLoose"]);
  if (input.finalQc) checkHolds(input.checks, good - dev.deviatedQty, bad + dev.deviatedQty);
  const fgBin = good === 0 || input.finalQc ? null
    : input.toCode?.trim() ? await db.location.findFirst({ where: { code: input.toCode.trim(), active: true } }) : await defaultBin(db, ["FG"]);
  if (good > 0 && !input.finalQc && (!fgBin || storeOfLocation(fgBin) !== "FG")) throw new DomainError("Choose a bin in the FG store.", ["toCode"]);

  // Packs Count & label split this lot into, waiting at assembly: QA checks them as the one lot they are, so they join it again first.
  const packs = (await atAssembly(db)).filter((r) => r.parent === input.lotNumber.trim() && !r.passed).map((r) => r.lotNumber);
  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUnique({ where: { lotNumber: input.lotNumber.trim() } });
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    if (lot.pdiStatus === "HOLD") throw new DomainError(`Lot ${lot.lotNumber} is on hold. Release it first.`);
    if (packs.length) {
      const ids = (await tx.lot.findMany({ where: { lotNumber: { in: packs } }, select: { id: true } })).map((p) => p.id);
      await joinPacksIn(tx, lot.id, ids, { type: "ASSEMBLY" }, input.userId);
    }
    const held = await tx.stockBalance.findFirst({ where: { lotId: lot.id, location: { type: "ASSEMBLY" } } });
    const out = Number(held?.qty ?? 0);
    if (!held || good + bad > out) throw new DomainError(`Only ${out} of ${lot.lotNumber} ${out === 1 ? "is" : "are"} at assembly.`, ["good", "bad"]);
    const done = Number(held.assembledQty);
    if (input.finalQc && good + bad > done) throw new DomainError(done > 0 ? `Only ${done} of ${lot.lotNumber} are assembled so far. Production marks the rest as finished first.` : `${lot.lotNumber} is still being assembled. Production marks it as finished first (Production, Assembly).`, ["checked"]);

    const bin = good === 0 ? null : input.finalQc ? { id: held.locationId, code: (await tx.location.findUniqueOrThrow({ where: { id: held.locationId } })).code } : fgBin;
    const report = input.finalQc ? await nextNumber(tx, "QR", "qcInspection") : null;
    let rejected: Awaited<ReturnType<typeof rejectParts>> | null = null;
    if (bad > 0 && report) {
      rejected = await rejectParts(tx, { lot, from: [{ locationId: held.locationId, regrind, scrap: bad - regrind }], stage: "FINAL_QC", reason, report, refType: ASSEMBLY_QC, bopsOut: input.bopsOut, stuck: input.stuck, userId: input.userId });
    } else if (bad > 0) {
      const took = await tx.stockBalance.updateMany({ where: { id: held.id, qty: { gte: bad } }, data: { qty: { decrement: bad } } });
      if (took.count !== 1) throw new DomainError("These parts were just checked by someone else. Refresh the page.");
      await tx.stockTransaction.create({ data: { type: "SCRAP", lotId: lot.id, locationId: held.locationId, qty: -bad, refType: ASSEMBLY_QC, note: reason, userId: input.userId } });
    }

    // What QA checked no longer waits for it; good parts that stay as this lot keep counting as assembled.
    const total = await tx.stockBalance.aggregate({ where: { lotId: lot.id }, _sum: { qty: true } }), restWaits = Number(total._sum.qty ?? 0) > good;
    const staysHere = !!input.finalQc && !restWaits;
    if (input.finalQc) await tx.stockBalance.update({ where: { id: held.id }, data: { assembledQty: staysHere ? good : r3(done - good - bad) } });

    const qcStatus = dev.deviatedQty > 0 ? "DEVIATED" as const : lot.qcStatus;
    let passed = lot;
    if (bin) {
      // Final QC isn't PDI: those parts are packed and then sampled at PDI like any lot. The older check straight into an FG bin releases them.
      const checked = input.finalQc ? {} : { pdiStatus: "RELEASED" as const, pdiNote: "Passed after assembly", pdiById: input.userId, pdiAt: new Date() };
      // Passed parts never share a lot with parts still waiting, at assembly or in WIP: only a lot QA has passed whole may go to FG.
      const uncheckedStay = !!input.finalQc && restWaits;
      if ((!input.finalQc && lot.pdiStatus === "PENDING" && restWaits) || uncheckedStay) {
        const took = await tx.stockBalance.updateMany({ where: { id: held.id, qty: { gte: good } }, data: { qty: { decrement: good } } });
        if (took.count !== 1) throw new DomainError("These parts were just checked by someone else. Refresh the page.");
        passed = await tx.lot.create({
          data: {
            lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: lot.itemId, supplierLotNo: lot.supplierLotNo, receivedQty: good, receivedAt: lot.receivedAt,
            expiryDate: lot.expiryDate, qcStatus, pdiStatus: lot.pdiStatus, demandLineId: lot.demandLineId, ...checked,
          },
        });
        await tx.stockBalance.create({ data: { lotId: passed.id, locationId: bin.id, qty: good, ...(input.finalQc && { assembledQty: good, assembledAt: held.assembledAt, assembledById: held.assembledById }) } });
        await tx.stockTransaction.createMany({ data: [
          { type: "TRANSFER", lotId: lot.id, locationId: held.locationId, qty: -good, refType: ASSEMBLY_QC, refId: passed.lotNumber, userId: input.userId },
          { type: "TRANSFER", lotId: passed.id, locationId: bin.id, qty: good, refType: ASSEMBLY_QC, refId: lot.lotNumber, userId: input.userId },
        ] });
      } else {
        if (bin.id !== held.locationId) await moveWithin(tx, lot.id, held.locationId, bin.id, good, { type: "TRANSFER", userId: input.userId, refType: ASSEMBLY_QC });
        if (lot.pdiStatus === "PENDING" && !input.finalQc) await tx.lot.update({ where: { id: lot.id }, data: checked });
        if (qcStatus !== lot.qcStatus) await tx.lot.update({ where: { id: lot.id }, data: { qcStatus } });
      }
    }
    const went = { regrind: rejected?.regrind ?? regrind, scrap: rejected?.scrap ?? bad - regrind };
    if (report) {
      const undo: QcUndo = { sourceLotId: lot.id, fromLocationId: held.locationId, toLocationId: bin?.id ?? null, pdiStatus: lot.pdiStatus, qcStatus: lot.qcStatus };
      await tx.qcInspection.create({ data: {
        lotId: passed.id, decision: decisionOf(good, dev.deviatedQty), stage: "FINAL_QC", reportNumber: report, checks: input.checks?.map((c) => ({ ...c })), ...presetStamp(input.preset), undo: { ...undo }, passQty: good, failQty: bad, ...dev,
        regrindQty: went.regrind, scrapQty: went.scrap, rejectAction: actionOf(went.regrind, went.scrap), rejectLotId: rejected?.regrindLotId, bopsOut: { create: rejected?.taken ?? [] }, remarks: (rejected?.reason ?? reason) || null, inspectedById: input.userId,
      } });
    }
    return { lotNumber: passed.lotNumber, bin: bin?.code ?? null, left: out - good - bad, ...(report && { report, ...went }) };
  });
}

import type { Stuck } from "@/lib/bop-recovery";
import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { atAssembly } from "./assembly";
import type { QcUndo } from "./qc-edit";
import { DomainError, nextNumber } from "./inventory";
import { storeOfLocation } from "@/lib/stores";
import { actionOf, rejectParts, type BopsOut } from "./rejects";
import { pendingScrap } from "./scrap";
import { joinPacksIn } from "./packs";

type Db = PrismaClient;

// The Quality screen's four checks, in the order a part meets them:
//   IQC       bought material in staging (approve, accept on deviation, or reject: return to the supplier or scrap)
//   First QC  moulded parts booked into staging, and the rejects booked at the press (pass; failed parts to regrind or scrap)
//   Final QC  parts back from assembly (pass to staging; failed parts to regrind or scrap)
//   PDI       finished goods before dispatch (release where they are; failed parts to regrind or scrap)
// What passes IQC, First QC and Final QC waits in store staging, where the store counts, labels and bins it. Every decision is a
// numbered QC report (QcInspection.reportNumber), so the store's staging and the home page can link to it.

export type QcStageKey = "IQC" | "FIRST_QC" | "FINAL_QC" | "PDI";
export const STAGE_LABEL: Record<QcStageKey, string> = { IQC: "IQC", FIRST_QC: "First QC", FINAL_QC: "Final QC", PDI: "PDI" };

export interface QcRow {
  /** What the row opens: a lot number, or `B:<bookingId>` for rejects booked at the press. */
  key: string;
  kind: "inspect" | "rejected" | "press" | "assembly" | "pdi";
  lotNumber: string | null;
  code: string; name: string; uom: string; qty: number;
  /** Supplier, machine, or where the parts are. */
  from: string;
  /** GRN or booking number. */
  ref: string | null;
  since: Date;
  status: string;
  tone: "warn" | "danger" | "info";
  automotive?: boolean;
}

const sum = (xs: { qty: unknown }[]) => xs.reduce((a, b) => a + Number(b.qty), 0);

/** Lots made here that wait for First QC: moulded parts booked into staging. */
const firstQcWhere = { qcStatus: "PENDING_QC" as const, grnLineId: null, returnSource: null, item: { category: "FG" as const } };

/** Bought lots QA rejected that are still here: IQC lists them until they are sent back or scrapped. */
const rejectedWhere = { qcStatus: "REJECTED" as const, parentLotId: null, grnLineId: { not: null }, balances: { some: { qty: { gt: 0 } } } };

export async function iqcQueue(db: Db = defaultDb): Promise<QcRow[]> {
  const [pending, rejected] = await Promise.all([
    db.lot.findMany({
      where: { qcStatus: "PENDING_QC", NOT: firstQcWhere }, orderBy: { receivedAt: "asc" },
      include: { item: true, balances: true, grnLine: { include: { grn: true, poLine: { include: { po: { include: { supplier: true } } } } } } },
    }),
    db.lot.findMany({
      where: rejectedWhere, orderBy: { receivedAt: "asc" },
      include: { item: true, balances: true, grnLine: { include: { grn: true, poLine: { include: { po: { include: { supplier: true } } } } } }, inspections: { where: { reopenedAt: null }, orderBy: { inspectedAt: "desc" }, take: 1 } },
    }),
  ]);
  return [
    ...pending.map((l): QcRow => ({
      key: l.lotNumber, kind: "inspect", lotNumber: l.lotNumber, code: l.item.code, name: l.item.name, uom: l.item.uom, qty: sum(l.balances),
      from: l.grnLine?.poLine.po.supplier.name ?? (l.returnSource ? "Returned" : "—"), ref: l.grnLine?.grn.grnNumber ?? l.reportRef ?? null,
      since: l.receivedAt, status: "Waiting for QC", tone: "warn", automotive: l.grnLine?.poLine.po.segment === "AUTOMOTIVE",
    })),
    ...rejected.map((l): QcRow => ({
      key: l.lotNumber, kind: "rejected", lotNumber: l.lotNumber, code: l.item.code, name: l.item.name, uom: l.item.uom, qty: sum(l.balances),
      from: l.grnLine?.poLine.po.supplier.name ?? "—", ref: l.grnLine?.grn.grnNumber ?? null,
      since: l.inspections[0]?.inspectedAt ?? l.receivedAt, status: l.inspections[0]?.rejectAction === "RETURN" ? "To send back" : "Return or scrap", tone: "danger", automotive: l.grnLine?.poLine.po.segment === "AUTOMOTIVE",
    })),
  ];
}

export async function firstQcQueue(db: Db = defaultDb): Promise<QcRow[]> {
  const [lots, press] = await Promise.all([
    db.lot.findMany({ where: { ...firstQcWhere, balances: { some: { qty: { gt: 0 } } } }, orderBy: { receivedAt: "asc" }, include: { item: true, balances: true } }),
    pendingScrap(db),
  ]);
  const bookings = await db.productionBooking.findMany({ where: { fgLotId: { in: lots.map((l) => l.id) } }, include: { machine: true } });
  const byLot = new Map(bookings.map((b) => [b.fgLotId, b]));
  return [
    ...lots.map((l): QcRow => {
      const b = byLot.get(l.id);
      return {
        key: l.lotNumber, kind: "inspect", lotNumber: l.lotNumber, code: l.item.code, name: l.item.name, uom: l.item.uom, qty: sum(l.balances),
        from: b ? `${b.machine.code} · shift ${b.shift}` : "—", ref: b?.bookingNumber ?? l.supplierLotNo, since: l.receivedAt, status: "Waiting for QC", tone: "warn",
      };
    }),
    ...press.map((p): QcRow => ({
      key: `B:${p.bookingId}`, kind: "press", lotNumber: null, code: p.part, name: "Rejected at the press", uom: "NOS", qty: p.remaining,
      from: p.machine, ref: p.bookingNumber, since: p.producedAt, status: "Rejects: regrind or scrap", tone: "danger",
    })),
  ];
}

export async function finalQcQueue(db: Db = defaultDb): Promise<QcRow[]> {
  // Parts QA passed wait at assembly for the store (WIP Release section), not for QA. Packs of one lot are one row, checked as that lot.
  // Parts still being assembled aren't here yet: production says when they are finished.
  const lots = new Map<string, { lotNumber: string; code: string; name: string; qty: number; since: Date; hold: boolean; packs: number }>();
  for (const r of (await atAssembly(db)).filter((x) => !x.passed && x.assembled > 0)) {
    const name = r.parent ?? r.lotNumber;
    const l = lots.get(name) ?? lots.set(name, { lotNumber: name, code: r.code, name: r.name, qty: 0, since: r.assembledAt ?? r.since, hold: false, packs: 0 }).get(name)!;
    l.qty += r.assembled; l.hold ||= r.hold; if ((r.assembledAt ?? r.since) < l.since) l.since = r.assembledAt ?? r.since; if (r.parent) l.packs++;
  }
  return [...lots.values()].map((r) => ({
    key: r.lotNumber, kind: "assembly", lotNumber: r.lotNumber, code: r.code, name: r.name, uom: "NOS", qty: r.qty,
    from: "Assembly", ref: null, since: r.since, status: r.hold ? "On hold" : `Assembled${r.packs > 1 ? `, ${r.packs} packs` : ""}`, tone: r.hold ? "danger" : "warn",
  }));
}

/** PDI is the check before dispatch, so it covers parts in a bin outside the WIP store: not staging, WIP or assembly. */
const atPdi = (l: { type: string; rack: string; store?: string | null }) => l.type === "STORAGE" && storeOfLocation(l) !== "WIP";

export async function pdiCheckQueue(db: Db = defaultDb): Promise<QcRow[]> {
  const lots = await db.lot.findMany({
    where: { pdiStatus: { in: ["PENDING", "HOLD"] }, qcStatus: { in: ["APPROVED", "DEVIATED"] }, balances: { some: { qty: { gt: 0 }, location: { type: "STORAGE" } } } },
    orderBy: { receivedAt: "asc" },
    include: { item: true, parentLot: { select: { lotNumber: true, supplierLotNo: true } }, balances: { where: { qty: { gt: 0 } }, include: { location: true } }, boxes: { where: { status: "IN_STOCK" }, select: { qty: true, locationId: true } } },
  });
  // One row per lot: packs Count & label once split it into are the lot, and PDI decides for all of it.
  const rows = new Map<string, QcRow & { boxes: number; boxed: number; bins: Set<string> }>();
  for (const l of lots) {
    const here = l.balances.filter((b) => atPdi(b.location));
    if (here.length === 0) continue;
    const name = l.parentLot?.lotNumber ?? l.lotNumber, hold = l.pdiStatus === "HOLD";
    const r = rows.get(name) ?? rows.set(name, {
      key: name, kind: "pdi", lotNumber: name, code: l.item.code, name: l.item.name, uom: l.item.uom, qty: 0, from: "", ref: l.parentLot?.supplierLotNo ?? l.supplierLotNo,
      since: l.pdiAt ?? l.receivedAt, status: "", tone: "warn", boxes: 0, boxed: 0, bins: new Set(),
    }).get(name)!;
    const mine = l.boxes.filter((b) => here.some((h) => h.locationId === b.locationId));
    r.qty += sum(here); r.boxes += mine.length; r.boxed += mine.reduce((a, b) => a + b.qty, 0);
    for (const h of here) r.bins.add(h.location.code);
    if (hold) r.tone = "danger";
    const at = l.pdiAt ?? l.receivedAt;
    if (at < r.since) r.since = at;
  }
  return [...rows.values()].map(({ boxes, boxed, bins, ...r }) => {
    const loose = r.qty - boxed;
    return {
      ...r, from: [...bins].join(", "),
      status: r.tone === "danger" ? "On hold" : boxes === 0 ? "Not packed yet" : `${boxes} box${boxes === 1 ? "" : "es"} to sample${loose > 0 ? `, ${loose.toLocaleString("en-IN")} loose` : ""}`,
    };
  });
}

export const QUEUES: Record<QcStageKey, (db?: Db) => Promise<QcRow[]>> = { IQC: iqcQueue, FIRST_QC: firstQcQueue, FINAL_QC: finalQcQueue, PDI: pdiCheckQueue };

const MARKED_RETURN = { rejectAction: "RETURN" as const, reopenedAt: null };

/** Rejected lots for the store to send back. `marked`: only those QA has already said go back (the others still wait for QA too). */
export const lotsToSendBack = (marked: boolean, db: Db = defaultDb) => db.lot.count({ where: { ...rejectedWhere, ...(marked && { inspections: { some: MARKED_RETURN } }) } });

/** How many wait at each check, without loading the rows. */
export async function pendingCounts(db: Db = defaultDb): Promise<Record<QcStageKey, number>> {
  const [iqc, rejected, first, press, assembly, pdi] = await Promise.all([
    db.lot.count({ where: { qcStatus: "PENDING_QC", NOT: firstQcWhere } }),
    // A lot already marked for return is the store's to send back, so it isn't QA's any more.
    db.lot.count({ where: { ...rejectedWhere, inspections: { none: MARKED_RETURN } } }),
    db.lot.count({ where: { ...firstQcWhere, balances: { some: { qty: { gt: 0 } } } } }),
    pendingScrap(db).then((r) => r.length),
    finalQcQueue(db).then((r) => r.length),
    pdiCheckQueue(db).then((r) => r.length),
  ]);
  return { IQC: iqc + rejected, FIRST_QC: first + press, FINAL_QC: assembly, PDI: pdi };
}

// ───────── Decisions ─────────

/** Failed parts of a check, split between regrind and scrap. The rest of the lot passes. */
export interface PartsCheck { lotNumber: string; regrind?: number; scrap?: number; reason?: string; userId?: string;
  /** Of the parts to regrind: how many of each bought-out part came out good (services/rejects.ts). */ bopsOut?: BopsOut;
  /** What couldn't be taken out, and of how many parts: those are scrapped instead. */ stuck?: Stuck }

/** A packed box at PDI: all of it fails, or it is opened and its parts are loose again. */
export interface BoxDecision { boxCode: string; to: "REGRIND" | "SCRAP" | "OPEN" }

/** Checks the split and the reason. `boxed` is what whole failed boxes add to it. */
function checkParts(input: PartsCheck, held: number, boxed = 0) {
  const regrind = input.regrind ?? 0, scrap = input.scrap ?? 0, at = ["regrindLoose", "scrapLoose"];
  if ([regrind, scrap].some((x) => !Number.isInteger(x) || x < 0)) throw new DomainError("Enter the failed parts as whole numbers.", at);
  const fail = regrind + scrap + boxed;
  if (fail > held) throw new DomainError(`Only ${held.toLocaleString("en-IN")} parts are waiting; ${fail.toLocaleString("en-IN")} can't fail.`, at);
  const reason = input.reason?.trim() ?? "";
  if (fail > 0 && reason.length < 3) throw new DomainError("Say what is wrong with the failed parts.", ["reason"]);
  return { regrind, scrap, fail, reason };
}

/** First QC of moulded parts in staging. Passed parts stay in staging, released for the store to count, label and bin. */
export async function decideFirstQc(input: PartsCheck, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUnique({ where: { lotNumber: input.lotNumber.trim() }, include: { item: true, balances: { where: { qty: { gt: 0 } }, include: { location: true } } } });
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    if (lot.qcStatus !== "PENDING_QC" || lot.grnLineId || lot.item.category !== "FG") throw new DomainError(`Lot ${lot.lotNumber} isn't waiting for First QC.`);
    const at = lot.balances.find((b) => b.location.type === "STAGING");
    if (!at) throw new DomainError(`Lot ${lot.lotNumber} isn't in staging.`);
    const held = Number(at.qty);
    const { regrind, scrap, fail, reason } = checkParts(input, held);
    const report = await nextNumber(tx, "QR", "qcInspection");
    const out = fail > 0 ? await rejectParts(tx, { lot, from: [{ locationId: at.locationId, regrind, scrap }], stage: "FIRST_QC", reason, report, bopsOut: input.bopsOut, stuck: input.stuck, userId: input.userId }) : null;
    const went = { regrind: out?.regrind ?? regrind, scrap: out?.scrap ?? scrap };
    const pass = held - fail;
    const done = await tx.lot.updateMany({ where: { id: lot.id, qcStatus: "PENDING_QC" }, data: { qcStatus: pass > 0 ? "APPROVED" : "REJECTED" } });
    if (done.count !== 1) throw new DomainError("This lot was just checked by someone else. Refresh the page.");
    await tx.qcInspection.create({ data: {
      lotId: lot.id, decision: pass > 0 ? "APPROVED" : "REJECTED", stage: "FIRST_QC", reportNumber: report, passQty: pass, failQty: fail,
      regrindQty: went.regrind, scrapQty: went.scrap, rejectAction: actionOf(went.regrind, went.scrap), rejectLotId: out?.regrindLotId, bopsOut: { create: out?.taken ?? [] }, remarks: (out?.reason ?? reason) || null, inspectedById: input.userId,
    } });
    return { report, pass, fail, ...went, regrindLotId: out?.regrindLotId ?? null };
  });
}

/**
 * PDI: what passes is released where it is, ready to dispatch. A packed box fails whole, or is opened so that only its bad parts fail;
 * the other failed parts come out of loose stock.
 */
/**
 * PDI: QA samples the packed boxes of a lot and decides for the whole lot. `sample` is the boxes QA opened; any of them can fail whole or be
 * opened so some of its parts fail (`boxes`). Passing releases every box of the lot, sampled or not; `hold` stops the lot instead, with the
 * reason. Packs Count & label once split the lot into are folded back into it first, so the lot is one decision and one report.
 */
export async function decidePdiCheck(input: PartsCheck & { boxes?: BoxDecision[]; sample?: string[]; hold?: boolean }, db: Db = defaultDb) {
  const name = input.lotNumber.trim();
  const packs = await db.lot.findMany({
    where: { parentLot: { lotNumber: name }, pdiStatus: { in: ["PENDING", "HOLD"] }, balances: { some: { qty: { gt: 0 } } } },
    select: { id: true, balances: { where: { qty: { gt: 0 } }, select: { location: true } } },
  });
  const packIds = packs.map((p) => p.id), packBins = [...new Set(packs.flatMap((p) => p.balances.filter((b) => atPdi(b.location)).map((b) => b.location.id)))];
  return db.$transaction(async (tx) => {
    if (packBins.length) {
      const parent = await tx.lot.findUnique({ where: { lotNumber: name }, select: { id: true } });
      if (parent) await joinPacksIn(tx, parent.id, packIds, { id: { in: packBins } }, input.userId);
    }
    if (input.hold) {
      const reason = input.reason?.trim() ?? "";
      if (reason.length < 3) throw new DomainError("Say why the lot is held.", ["reason"]);
      const held = await tx.lot.updateMany({ where: { lotNumber: name, pdiStatus: { in: ["PENDING", "HOLD"] } }, data: { pdiStatus: "HOLD", pdiNote: `Held at PDI: ${reason}`, pdiById: input.userId, pdiAt: new Date() } });
      if (held.count !== 1) throw new DomainError(`Lot ${name} isn't waiting for PDI.`);
      return { report: null, pass: 0, fail: 0, regrind: 0, scrap: 0, held: true, boxes: 0, sampled: 0 };
    }
    const lot = await tx.lot.findUnique({
      where: { lotNumber: input.lotNumber.trim() },
      include: { item: true, balances: { where: { qty: { gt: 0 } }, include: { location: true } }, boxes: { where: { status: "IN_STOCK" } } },
    });
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    if (lot.pdiStatus !== "PENDING" && lot.pdiStatus !== "HOLD") throw new DomainError(`Lot ${lot.lotNumber} isn't waiting for PDI.`);
    if (lot.qcStatus !== "APPROVED" && lot.qcStatus !== "DEVIATED") throw new DomainError(`Lot ${lot.lotNumber} hasn't passed its earlier QC yet.`);
    const here = lot.balances.filter((b) => atPdi(b.location));
    const held = sum(here);
    if (held <= 0) throw new DomainError(`Nothing of ${lot.lotNumber} is in the FG store.`);
    const boxesHere = lot.boxes.filter((x) => here.some((b) => b.locationId === x.locationId));
    const sample = [...new Set((input.sample ?? []).map((c) => c.trim()).filter(Boolean))];
    for (const code of sample) if (!boxesHere.some((x) => x.boxCode === code)) throw new DomainError(`Box ${code} isn't a box of ${lot.lotNumber} in the FG store. Refresh the page.`);
    // Callers that don't sample (older ones, fixtures) check every box, as before.
    if (input.sample && boxesHere.length > 0 && sample.length === 0) throw new DomainError("Tick the boxes you opened for the sample.", ["sample"]);
    for (const d of input.boxes ?? []) if (input.sample && !sample.includes(d.boxCode)) throw new DomainError(`Box ${d.boxCode} isn't in the sample. Only a box you opened can fail.`);
    const picked = (input.boxes ?? []).map((d) => {
      const box = lot.boxes.find((x) => x.boxCode === d.boxCode && here.some((b) => b.locationId === x.locationId));
      if (!box) throw new DomainError(`Box ${d.boxCode} isn't in stock any more. Refresh the page.`);
      if (box.dispatchId) throw new DomainError(`Box ${d.boxCode} is on a dispatch. Take it off the load first.`);
      return { box, to: d.to };
    });
    const inBoxes = (to: BoxDecision["to"], at?: string) => picked.filter((p) => p.to === to && (!at || p.box.locationId === at)).reduce((a, p) => a + p.box.qty, 0);
    const loose = checkParts(input, held, inBoxes("REGRIND") + inBoxes("SCRAP"));
    const { fail, reason } = loose, regrind = loose.regrind + inBoxes("REGRIND"), scrap = loose.scrap + inBoxes("SCRAP");
    // What is loose in each bin: the parts outside boxes, and those of the boxes opened now.
    const free = here.map((b) => ({
      locationId: b.locationId, regrind: inBoxes("REGRIND", b.locationId), scrap: inBoxes("SCRAP", b.locationId),
      free: Math.max(0, Number(b.qty) - lot.boxes.filter((x) => x.locationId === b.locationId).reduce((a, x) => a + x.qty, 0)) + inBoxes("OPEN", b.locationId),
    })).sort((a, b) => b.free - a.free);
    const free0 = free.reduce((a, x) => a + x.free, 0);
    if (loose.regrind + loose.scrap > free0) throw new DomainError(`Only ${free0.toLocaleString("en-IN")} parts of ${lot.lotNumber} are loose. Fail whole boxes, or open a box to fail some of its parts.`, ["regrindLoose", "scrapLoose"]);
    for (const kind of ["regrind", "scrap"] as const) {
      let left = loose[kind];
      for (const x of free) { const take = Math.min(left, x.free); x[kind] += take; x.free -= take; left -= take; }
    }
    for (const p of picked) {
      const done = await tx.fgBox.updateMany({ where: { id: p.box.id, status: "IN_STOCK", dispatchId: null }, data: { status: p.to === "OPEN" ? "OPENED" : "REJECTED" } });
      if (done.count !== 1) throw new DomainError(`Box ${p.box.boxCode} was just changed by someone else. Refresh the page.`);
    }
    const report = await nextNumber(tx, "QR", "qcInspection");
    const out = fail > 0 ? await rejectParts(tx, { lot, from: free, stage: "PDI", reason, report, bopsOut: input.bopsOut, stuck: input.stuck, userId: input.userId }) : null;
    const went = { regrind: out?.regrind ?? regrind, scrap: out?.scrap ?? scrap };
    const undo: QcUndo = { pdiStatus: lot.pdiStatus, rejected: picked.filter((p) => p.to !== "OPEN").map((p) => p.box.id), opened: picked.filter((p) => p.to === "OPEN").map((p) => p.box.id), sample };
    const pass = held - fail;
    const sampled = sample.length ? `Sampled ${sample.length} of ${boxesHere.length} box${boxesHere.length === 1 ? "" : "es"}` : "";
    const done = await tx.lot.updateMany({ where: { id: lot.id, pdiStatus: lot.pdiStatus }, data: { pdiStatus: "RELEASED", pdiNote: [sampled, reason].filter(Boolean).join(". ") || null, pdiById: input.userId, pdiAt: new Date() } });
    if (done.count !== 1) throw new DomainError("This lot was just checked by someone else. Refresh the page.");
    await tx.qcInspection.create({ data: {
      lotId: lot.id, decision: pass > 0 ? "APPROVED" : "REJECTED", stage: "PDI", reportNumber: report, undo: { ...undo }, passQty: pass, failQty: fail,
      regrindQty: went.regrind, scrapQty: went.scrap, rejectAction: actionOf(went.regrind, went.scrap), rejectLotId: out?.regrindLotId, bopsOut: { create: out?.taken ?? [] }, remarks: (out?.reason ?? reason) || null, inspectedById: input.userId,
    } });
    return { report, pass, fail, ...went, held: false, boxes: boxesHere.length - picked.filter((p) => p.to !== "OPEN").length, sampled: sample.length };
  });
}

/** A lot rejected at IQC that is scrapped rather than returned: all of it leaves stock, on the report that rejected it. */
export async function scrapRejectedLot(input: { lotNumber: string; reason?: string; userId?: string }, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUnique({ where: { lotNumber: input.lotNumber.trim() }, include: { balances: { where: { qty: { gt: 0 } } }, inspections: { where: { reopenedAt: null }, orderBy: { inspectedAt: "desc" }, take: 1 } } });
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    if (lot.qcStatus !== "REJECTED") throw new DomainError(`Lot ${lot.lotNumber} wasn't rejected.`);
    if (lot.balances.length === 0) throw new DomainError(`Nothing of ${lot.lotNumber} is left in stock.`);
    const qc = lot.inspections[0];
    const report = qc?.reportNumber ?? await nextNumber(tx, "QR", "qcInspection");
    for (const b of lot.balances) {
      await tx.stockBalance.update({ where: { id: b.id }, data: { qty: 0 } });
      await tx.stockTransaction.create({ data: { type: "SCRAP", lotId: lot.id, locationId: b.locationId, qty: -Number(b.qty), refType: "QC", refId: report, note: input.reason?.trim() || qc?.remarks || "Failed inward QC", userId: input.userId } });
    }
    if (qc) await tx.qcInspection.update({ where: { id: qc.id }, data: { rejectAction: "SCRAP", reportNumber: report } });
    return { report };
  });
}

/** A lot rejected at IQC with nothing decided about it yet (older rejects): marks it for return, and the store raises the debit note. */
export async function returnRejectedLot(input: { lotNumber: string }, db: Db = defaultDb) {
  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUnique({ where: { lotNumber: input.lotNumber.trim() }, include: { balances: { where: { qty: { gt: 0 } } }, inspections: { where: { reopenedAt: null }, orderBy: { inspectedAt: "desc" }, take: 1 } } });
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    const qc = lot.inspections[0];
    if (lot.qcStatus !== "REJECTED" || !qc) throw new DomainError(`Lot ${lot.lotNumber} wasn't rejected.`);
    if (!lot.grnLineId) throw new DomainError(`Lot ${lot.lotNumber} wasn't received against a PO, so there is no supplier to return it to.`);
    if (lot.balances.length === 0) throw new DomainError(`Nothing of ${lot.lotNumber} is left in stock.`);
    if (qc.rejectAction === "RETURN") throw new DomainError(`Lot ${lot.lotNumber} is already marked for return. The store sends it back.`);
    const report = qc.reportNumber ?? await nextNumber(tx, "QR", "qcInspection");
    await tx.qcInspection.update({ where: { id: qc.id }, data: { rejectAction: "RETURN", reportNumber: report } });
    return { report };
  });
}

// ───────── Reports ─────────

export interface ReportBop { code: string; name: string; uom: string; good: number; scrap: number; lot: string | null }
export interface QcReport {
  id: string; reportNumber: string | null; stage: QcStageKey; at: Date; lotNumber: string; code: string; name: string; uom: string;
  decision: string; pass: number | null; fail: number | null; /** Of the failed parts. */ regrind: number; scrap: number; /** Taken out of the parts that were reground. */ bops: ReportBop[]; action: string | null; remarks: string | null; inspector: string | null;
  mfi: number | null; moisturePct: number | null; density: number | null; tensile: number | null; coaUrl: string | null; regrindLot: string | null;
  /** A decision about press rejects (kept on the booking), not a lot's report. */
  press: boolean;
  /** Set when the decision was taken back to be made again. */
  edited: { at: Date; by: string | null } | null;
}

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const withBops = { bopsOut: { include: { item: { select: { code: true, name: true, uom: true } }, lot: { select: { lotNumber: true } } } } } as const;
const bopsOf = (rows: Prisma.BopRecoveryGetPayload<typeof withBops.bopsOut>[]): ReportBop[] =>
  rows.map((b) => ({ code: b.item.code, name: b.item.name, uom: b.item.uom, good: Number(b.goodQty), scrap: Number(b.scrapQty), lot: b.lot?.lotNumber ?? null }));

/** The reports of one check, newest first. */
export async function qcReports(stage: QcStageKey, opts: { days?: number; take?: number; id?: string } = {}, db: Db = defaultDb): Promise<QcReport[]> {
  const since = new Date(Date.now() - (opts.days ?? 90) * 86_400_000);
  const rows = await db.qcInspection.findMany({
    where: opts.id ? { stage, OR: [{ id: opts.id }, { reportNumber: opts.id }] } : { stage, inspectedAt: { gte: since } },
    orderBy: { inspectedAt: "desc" }, take: opts.take ?? 300, include: { lot: { include: { item: true } }, ...withBops },
  });
  const [people, regrind] = await Promise.all([
    db.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.inspectedById, r.reopenedById]).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    db.lot.findMany({ where: { id: { in: rows.map((r) => r.rejectLotId).filter((x): x is string => !!x) } }, select: { id: true, lotNumber: true } }),
  ]);
  const who = new Map(people.map((p) => [p.id, p.name])), rg = new Map(regrind.map((l) => [l.id, l.lotNumber]));
  const reports = rows.map((r): QcReport => ({
    id: r.id, reportNumber: r.reportNumber, stage: r.stage, at: r.inspectedAt, lotNumber: r.lot.lotNumber, code: r.lot.item.code, name: r.lot.item.name, uom: r.lot.item.uom,
    decision: r.decision,
    // IQC decides a whole lot, so reports from before the quantities were kept still say how much.
    pass: n(r.passQty) ?? (r.stage === "IQC" ? (r.decision === "REJECTED" ? 0 : Number(r.lot.receivedQty)) : null),
    fail: n(r.failQty) ?? (r.stage === "IQC" ? (r.decision === "REJECTED" ? Number(r.lot.receivedQty) : 0) : null),
    regrind: n(r.regrindQty) ?? 0, scrap: n(r.scrapQty) ?? 0, bops: bopsOf(r.bopsOut), action: r.rejectAction, remarks: r.remarks, inspector: r.inspectedById ? who.get(r.inspectedById) ?? null : null,
    mfi: n(r.mfi), moisturePct: n(r.moisturePct), density: n(r.density), tensile: n(r.tensile), coaUrl: r.coaUrl, regrindLot: r.rejectLotId ? rg.get(r.rejectLotId) ?? null : null,
    press: false, edited: r.reopenedAt && { at: r.reopenedAt, by: r.reopenedById ? who.get(r.reopenedById) ?? null : null },
  }));
  if (stage !== "FIRST_QC") return reports;

  // Rejects booked at the press are decided on the booking, not on a lot; their decisions belong to the same log.
  const press = await db.scrapDisposition.findMany({
    where: opts.id ? { id: opts.id } : { createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: opts.take ?? 300,
    include: { booking: { include: { bom: { include: { fgItem: true } } } }, ...withBops },
  });
  const [by, lots] = await Promise.all([
    db.user.findMany({ where: { id: { in: press.flatMap((p) => [p.approvedById, p.reopenedById]).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    db.lot.findMany({ where: { id: { in: press.map((p) => p.regrindLotId).filter((x): x is string => !!x) } }, select: { id: true, lotNumber: true } }),
  ]);
  return [...reports, ...press.map((p): QcReport => ({
    id: p.id, reportNumber: null, stage, at: p.createdAt, lotNumber: p.booking.bookingNumber, code: p.booking.bom.fgItem.code, name: p.booking.bom.fgItem.name, uom: "NOS",
    decision: "REJECTED", pass: 0, fail: p.parts, regrind: p.kind === "REGRIND" ? p.parts : 0, scrap: p.kind === "REGRIND" ? 0 : p.parts, bops: bopsOf(p.bopsOut), action: p.kind === "REGRIND" ? "REGRIND" : "SCRAP", remarks: p.note ?? "Rejected at the press",
    inspector: by.find((u) => u.id === p.approvedById)?.name ?? null, mfi: null, moisturePct: null, density: null, tensile: null, coaUrl: null,
    regrindLot: lots.find((l) => l.id === p.regrindLotId)?.lotNumber ?? null,
    press: true, edited: p.reopenedAt && { at: p.reopenedAt, by: by.find((u) => u.id === p.reopenedById)?.name ?? null },
  }))].sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** The latest report of each lot (by lot number), for links from store staging. */
export async function latestReports(lotNumbers: string[], db: Db = defaultDb): Promise<Map<string, { id: string; stage: QcStageKey }>> {
  if (lotNumbers.length === 0) return new Map();
  const rows = await db.qcInspection.findMany({ where: { reopenedAt: null, lot: { lotNumber: { in: lotNumbers } } }, orderBy: { inspectedAt: "desc" }, select: { id: true, stage: true, lot: { select: { lotNumber: true } } } });
  const out = new Map<string, { id: string; stage: QcStageKey }>();
  for (const r of rows) if (!out.has(r.lot.lotNumber)) out.set(r.lot.lotNumber, { id: r.id, stage: r.stage });
  return out;
}

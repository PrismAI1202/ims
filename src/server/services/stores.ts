import type { PrismaClient, ReturnSource } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { storeByKind, storeOfCategory, storeOfLocation, type StoreKind } from "@/lib/stores";
import { DomainError, moveWithin, nextNumber, transferIn } from "./inventory";
import { leftOut } from "@/lib/job-materials";
import { MACHINE_RETURN } from "./returns";
import { adjust } from "./stockcount";

type Db = PrismaClient;
const DAY = 86_400_000;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// The store incharge's work on the Stores page: count and store what QA approved, take returned material in with its paper trail,
// move moulded parts from WIP to FG or out for assembly, and keep an eye on issue slips with material still out.

// ───────── Staging: count and store ─────────

export interface CountAndStoreInput {
  lotNumber: string; countedQty: number; toCode: string; userId?: string;
  /** Count & label: one label per pack of this size. Smaller than the count, the lot is split into packs (child lots) in the bin. */
  packSize?: number;
  /** Why the count differs from the system. Required when it does: the stock changes at once, so the reason stays with it. */
  reason?: string;
}

export const MAX_PACKS = 500;

/** How a count splits into packs: full packs, then one part pack. One pack when the size is missing or covers it all. */
export function packSplit(qty: number, packSize?: number): number[] {
  if (!(qty > 0)) return [];
  if (!packSize || !(packSize > 0) || packSize >= qty - 1e-9) return [r3(qty)];
  const full = Math.floor((qty + 1e-9) / packSize);
  const rest = r3(qty - full * packSize);
  return [...Array<number>(full).fill(r3(packSize)), ...(rest > 1e-9 ? [rest] : [])];
}

/** Pack lot numbers: the parent's number and the pack, "LOT-…-P03". */
export const packLotNumber = (parent: string, n: number, of: number) => `${parent}-P${String(n).padStart(String(of).length < 2 ? 2 : String(of).length, "0")}`;

/**
 * The store's last step for a lot QA has released: count it in staging and put it in a bin of its store. A count that differs
 * from the system changes the stock at once, with the reason, and is kept as a stock count; what was counted is then stored. A lot
 * counted as 0 leaves the stock, and nothing is stored.
 */
export interface CountAndStoreResult { lotNumber: string; stored: boolean; difference: number; packs: string[] }
type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

export async function countAndStore(input: CountAndStoreInput, db: Db = defaultDb): Promise<CountAndStoreResult> {
  return db.$transaction((tx) => countAndStoreIn(tx, input));
}

/** Count & label for several lots at once (the Staging list's "Count & label selected"): all are stored, or none. */
export async function countAndStoreMany(inputs: CountAndStoreInput[], db: Db = defaultDb): Promise<CountAndStoreResult[]> {
  if (inputs.length === 0) throw new DomainError("Pick at least one lot.");
  return db.$transaction(async (tx) => {
    const out: CountAndStoreResult[] = [];
    for (const input of inputs) out.push(await countAndStoreIn(tx, input));
    return out;
  }, { timeout: 60_000 });
}

export async function countAndStoreIn(tx: Tx, input: CountAndStoreInput): Promise<CountAndStoreResult> {
  if (!Number.isFinite(input.countedQty) || input.countedQty < 0) throw new DomainError(`Enter the counted quantity of ${input.lotNumber}.`, ["countedQty"]);
  if (input.packSize !== undefined && !(input.packSize > 0)) throw new DomainError("The pack size must be above 0.", ["packSize"]);
  const split = packSplit(input.countedQty, input.packSize);
  if (split.length > MAX_PACKS) throw new DomainError(`That makes ${split.length} labels; use a bigger pack size (at most ${MAX_PACKS} packs a lot).`, ["packSize"]);
  {
    const lot = await tx.lot.findUnique({
      where: { lotNumber: input.lotNumber.trim() },
      include: { item: true, balances: { where: { qty: { gt: 0 }, location: { type: "STAGING" } }, include: { location: true } } },
    });
    if (!lot) throw new DomainError(`Unknown lot ${input.lotNumber}.`);
    if (lot.qcStatus === "PENDING_QC") throw new DomainError(`Lot ${lot.lotNumber} is still waiting for QC.`);
    if (lot.qcStatus === "REJECTED") throw new DomainError(`Lot ${lot.lotNumber} was rejected by QC; send it back to the supplier instead.`);
    if (lot.balances.length === 0) throw new DomainError(`Nothing of lot ${lot.lotNumber} is left in staging.`);
    const pending = await tx.stockCount.findFirst({ where: { status: { in: ["OPEN", "SUBMITTED"] }, lines: { some: { lotId: lot.id } }, locationId: { in: lot.balances.map((b) => b.locationId) } } });
    if (pending) throw new DomainError(`A count of ${lot.lotNumber} (${pending.countNumber}) is still open in staging. Finish that count first.`);

    const system = lot.balances.reduce((a, b) => a + Number(b.qty), 0);
    const difference = r3(input.countedQty - system);
    if (Math.abs(difference) > 1e-9) {
      if ((input.reason?.trim().length ?? 0) < 3) throw new DomainError(`You counted ${input.countedQty} of ${lot.lotNumber}, but the system has ${system}. Say why it is different.`, [`reason_${lot.lotNumber}`]);
      const now = new Date();
      const count = await tx.stockCount.create({
        data: {
          countNumber: await nextNumber(tx, "SC", "stockCount"), locationId: lot.balances[0].locationId, status: "APPROVED",
          countedById: input.userId, submittedAt: now, decidedAt: now, decidedById: input.userId, note: `Store: ${input.reason!.trim()}`,
          lines: { create: [{ lotId: lot.id, systemQty: system, countedQty: input.countedQty }] },
        },
      });
      // More than expected is added where the lot stands; less is taken from each place in turn.
      let left = difference;
      for (const b of lot.balances) {
        const change = r3(left > 0 ? left : Math.max(left, -Number(b.qty)));
        if (Math.abs(change) < 1e-9) break;
        await adjust(tx, { lotId: lot.id, lotNumber: lot.lotNumber }, b.locationId, b.location.code, change, count.id, input.userId);
        left = r3(left - change);
      }
      if (input.countedQty < 1e-9) return { lotNumber: lot.lotNumber, stored: false, difference, packs: [] };
    }

    const dest = await tx.location.findFirst({ where: { code: input.toCode.trim(), active: true } });
    if (!dest) throw new DomainError(`Unknown bin ${input.toCode}.`, ["toCode"]);
    if (dest.type !== "STORAGE") throw new DomainError("Store it in a rack bin, not staging.", ["toCode"]);
    const want = storeOfCategory(lot.item.category);
    const got = storeOfLocation(dest);
    if (got !== want && !(want === "WIP" && got === "FG")) {
      throw new DomainError(`${dest.code} is in the ${storeByKind(got!).label} store; ${lot.item.code} belongs in the ${storeByKind(want).label} store.`, ["toCode"]);
    }
    const staged = await tx.stockBalance.findMany({ where: { lotId: lot.id, locationId: { in: lot.balances.map((b) => b.locationId) }, qty: { gt: 0 } } });
    for (const b of staged) {
      await moveWithin(tx, lot.id, b.locationId, dest.id, Number(b.qty), { type: "TRANSFER", userId: input.userId, refType: "PUTAWAY" });
    }
    if (split.length <= 1) return { lotNumber: lot.lotNumber, stored: true, difference, packs: [] };

    // Split into packs in the bin: the parent goes out of it and each pack comes in, so the bin's balance and the ledger still agree.
    // Packs keep everything that traces the lot (GRN line, supplier lot, make, received date for FIFO, QC and return details).
    const packs: string[] = [];
    await tx.stockBalance.update({ where: { lotId_locationId: { lotId: lot.id, locationId: dest.id } }, data: { qty: { decrement: r3(input.countedQty) } } });
    await tx.stockTransaction.create({ data: { type: "TRANSFER", lotId: lot.id, locationId: dest.id, qty: -r3(input.countedQty), refType: "PACK_SPLIT", refId: lot.id, userId: input.userId } });
    for (const [i, qty] of split.entries()) {
      const pack = await tx.lot.create({
        data: {
          lotNumber: packLotNumber(lot.lotNumber, i + 1, split.length), itemId: lot.itemId, grnLineId: lot.grnLineId, parentLotId: lot.id, packNo: i + 1,
          supplierLotNo: lot.supplierLotNo, make: lot.make, receivedQty: qty, receivedAt: lot.receivedAt, expiryDate: lot.expiryDate,
          qcStatus: lot.qcStatus, pdiStatus: lot.pdiStatus, demandLineId: lot.demandLineId, returnSource: lot.returnSource, returnReason: lot.returnReason,
          reportRef: lot.reportRef, podRef: lot.podRef, returnForId: lot.returnForId,
        },
      });
      await tx.stockBalance.create({ data: { lotId: pack.id, locationId: dest.id, qty } });
      await tx.stockTransaction.create({ data: { type: "TRANSFER", lotId: pack.id, locationId: dest.id, qty, refType: "PACK_SPLIT", refId: lot.id, userId: input.userId } });
      packs.push(pack.lotNumber);
    }
    return { lotNumber: lot.lotNumber, stored: true, difference, packs };
  }
}

// ───────── Returns in: regrind and extracted BOPs ─────────

export interface ReceiveReturnInput {
  itemId: string; qty: number; source: ReturnSource; reason: string;
  reportRef?: string; podRef?: string; returnForId?: string; userId?: string;
}

/**
 * Material coming back into a store from rejected parts: regrind (from first QC, final QC, PDI or a customer return) or BOPs taken
 * out of them. Each comes with why (the QC report or log), the customer PO week or forecast it was made for, and the POD when a
 * customer sent it back. It lands in staging as its own lot, released (QA already decided on the parts), to be counted and stored.
 */
export async function receiveReturn(input: ReceiveReturnInput, db: Db = defaultDb) {
  if (!(input.qty > 0)) throw new DomainError("Quantity must be above 0.", ["qty"]);
  const reason = input.reason.trim(), reportRef = input.reportRef?.trim() || null, podRef = input.podRef?.trim() || null;
  if (reason.length < 3) throw new DomainError("Say why it came back.", ["reason"]);
  if (input.source !== "RUNNER" && !reportRef) throw new DomainError("Attach the QC report or log number it came back on.", ["reportRef"]);
  if (input.source === "CUSTOMER" && !podRef) throw new DomainError("A customer return needs its POD (proof of delivery) number.", ["podRef"]);
  if (!input.returnForId) throw new DomainError("Link it to the customer PO week or forecast it was made for.", ["returnForId"]);

  const [item, demand, staging] = await Promise.all([
    db.item.findUnique({ where: { id: input.itemId } }),
    db.demandLine.findUnique({ where: { id: input.returnForId } }),
    db.location.findFirst({ where: { type: "STAGING", active: true }, orderBy: { code: "asc" } }),
  ]);
  if (!item || !item.active) throw new DomainError("Choose an active item.", ["itemId"]);
  if (item.category !== "REGRIND" && item.category !== "BOP") throw new DomainError("Only regrind and BOPs taken out of rejected parts come back this way.", ["itemId"]);
  if (!demand) throw new DomainError("That customer PO week or forecast no longer exists.", ["returnForId"]);
  if (!staging) throw new DomainError("There is no staging area set up.");

  return db.$transaction(async (tx) => {
    const lot = await tx.lot.create({
      data: {
        lotNumber: await nextNumber(tx, "LOT", "lot"), itemId: item.id, supplierLotNo: reportRef ?? "RETURN", receivedQty: input.qty,
        qcStatus: "APPROVED", returnSource: input.source, returnReason: reason, reportRef, podRef, returnForId: demand.id,
      },
    });
    await tx.stockBalance.create({ data: { lotId: lot.id, locationId: staging.id, qty: input.qty } });
    await tx.stockTransaction.create({
      data: {
        type: item.category === "REGRIND" ? "REGRIND_IN" : "RETURN", lotId: lot.id, locationId: staging.id, qty: input.qty,
        refType: item.category === "REGRIND" ? "REGRIND_RETURN" : "BOP_EXTRACTION", refId: reportRef, userId: input.userId, note: reason,
      },
    });
    return lot;
  });
}

// ───────── WIP: send to FG (assembly is in assembly.ts) ─────────

async function wipBin(db: Db, fromCode: string) {
  const from = await db.location.findFirst({ where: { code: fromCode.trim(), active: true } });
  if (!from) throw new DomainError(`Unknown bin ${fromCode}.`);
  if (storeOfLocation(from) !== "WIP") throw new DomainError(`${from.code} isn't a WIP bin.`);
  return from;
}

/**
 * Shares `qty` out over lots in one bin, in the order given, each up to what of it is loose there (not boxed). Packs of one lot that
 * Count & label split are sent as one lot from the Release page, so the store doesn't pick pack by pack.
 */
export async function spreadOverLots(db: Db, lotNumbers: string[], fromId: string, qty: number) {
  const names = [...new Set(lotNumbers.map((l) => l.trim()).filter(Boolean))];
  if (names.length === 0) throw new DomainError("Pick a lot to send.");
  const lots = await db.lot.findMany({ where: { lotNumber: { in: names } }, select: { id: true, lotNumber: true } });
  for (const name of names) if (!lots.some((l) => l.lotNumber === name)) throw new DomainError(`Unknown lot ${name}.`);
  const [bals, boxes] = await Promise.all([
    db.stockBalance.findMany({ where: { locationId: fromId, lotId: { in: lots.map((l) => l.id) } }, select: { lotId: true, qty: true } }),
    db.fgBox.groupBy({ by: ["lotId"], where: { locationId: fromId, status: "IN_STOCK", lotId: { in: lots.map((l) => l.id) } }, _sum: { qty: true } }),
  ]);
  let left = qty;
  const picks: { lotNumber: string; qty: number }[] = [];
  for (const name of names) {
    if (left <= 1e-9) break;
    const lot = lots.find((l) => l.lotNumber === name)!;
    const free = Number(bals.find((b) => b.lotId === lot.id)?.qty ?? 0) - (boxes.find((b) => b.lotId === lot.id)?._sum.qty ?? 0);
    const take = Math.min(free, left);
    if (take > 1e-9) { picks.push({ lotNumber: name, qty: Math.round(take * 1000) / 1000 }); left -= take; }
  }
  if (left > 1e-9) throw new DomainError(`Only ${Math.round((qty - left) * 1000) / 1000} of ${names.length === 1 ? names[0] : "these packs"} can go out of this bin.`, ["qty"]);
  return picks;
}

/** Moves moulded parts from a WIP bin to an FG bin (for a pick list or a delivery in the plan). `lotNumbers`: the packs of one lot, sent together. */
export async function sendToFg(input: { lotNumber?: string; lotNumbers?: string[]; fromCode: string; toCode: string; qty: number; userId?: string }, db: Db = defaultDb) {
  if (!(input.qty > 0)) throw new DomainError("Quantity must be positive.", ["qty"]);
  const from = await wipBin(db, input.fromCode);
  const to = await db.location.findFirst({ where: { code: input.toCode.trim(), active: true } });
  if (!to) throw new DomainError(`Unknown bin ${input.toCode}.`, ["toCode"]);
  if (storeOfLocation(to) !== "FG") throw new DomainError(`${to.code} isn't an FG bin.`, ["toCode"]);
  const picks = await spreadOverLots(db, input.lotNumbers?.length ? input.lotNumbers : [input.lotNumber ?? ""], from.id, input.qty);
  return db.$transaction(async (tx) => {
    for (const p of picks) await transferIn(tx, { lotNumber: p.lotNumber, fromCode: from.code, toCode: to.code, qty: p.qty, userId: input.userId });
  });
}

// ───────── What each store holds ─────────

export interface StoreLot {
  lotId: string; lotNumber: string; qty: number; bins: string[]; receivedAt: Date; pdi: string; qc: string;
  boxed: number; supplier: string | null; make: string | null;
  returnSource: string | null; returnReason: string | null; reportRef: string | null; podRef: string | null;
  returnFor: ReturnFor | null;
  /** Count & label packs: the lot they were split from, and their order in it. */
  parent: string | null; packNo: number | null;
  /** What sits in each bin, and how much of it is boxed. */
  atBin: Record<string, { qty: number; boxed: number }>;
}
/** The customer PO week or forecast a returned lot was made for, enough to show it on click without opening Demand. */
export interface ReturnFor { id: string; type: string; ref: string; customer: string; part: string; due: string; qty: number; shipped: number; q: string }

export interface StoreItemRow { itemId: string; code: string; name: string; category: string; uom: string; qty: number; lots: StoreLot[] }

/** Stock in a store's bins (staging excluded), item by item with its lots, oldest first; only one item when `itemId` is given. */
export async function storeHoldings(kind: StoreKind, db: Db = defaultDb, itemId?: string): Promise<StoreItemRow[]> {
  const bins = (await db.location.findMany({ where: { type: "STORAGE" }, select: { id: true, type: true, rack: true, store: true } })).filter((l) => storeOfLocation(l) === kind);
  const balances = await db.stockBalance.findMany({
    where: { qty: { gt: 0 }, locationId: { in: bins.map((b) => b.id) }, ...(itemId ? { lot: { itemId } } : {}) },
    include: {
      location: true,
      lot: {
        include: {
          item: true, grnLine: { select: { grn: { select: { po: { select: { supplier: { select: { name: true } } } } } } } },
          parentLot: { select: { lotNumber: true } },
          returnFor: { select: { id: true, type: true, dueDate: true, qty: true, shippedQty: true, customerRef: true, customerPo: { select: { poNumber: true } }, customer: { select: { name: true } }, fgItem: { select: { code: true } } } },
        },
      },
    },
    orderBy: { lot: { receivedAt: "asc" } },
  });
  const mine = balances;
  const boxes = await db.fgBox.groupBy({ by: ["lotId", "locationId"], where: { status: "IN_STOCK", lotId: { in: mine.map((b) => b.lotId) } }, _sum: { qty: true } });
  const boxedAt = new Map(boxes.map((b) => [`${b.lotId}:${b.locationId}`, b._sum.qty ?? 0]));

  const items = new Map<string, StoreItemRow>();
  for (const b of mine) {
    const it = b.lot.item;
    const row = items.get(it.id) ?? items.set(it.id, { itemId: it.id, code: it.code, name: it.name, category: it.category, uom: it.uom, qty: 0, lots: [] }).get(it.id)!;
    const q = Number(b.qty);
    row.qty += q;
    let lot = row.lots.find((l) => l.lotId === b.lotId);
    if (!lot) {
      const f = b.lot.returnFor;
      lot = {
        lotId: b.lotId, lotNumber: b.lot.lotNumber, qty: 0, bins: [], receivedAt: b.lot.receivedAt, pdi: b.lot.pdiStatus, qc: b.lot.qcStatus, boxed: 0,
        supplier: b.lot.grnLine?.grn.po.supplier.name ?? null, make: b.lot.make,
        returnSource: b.lot.returnSource, returnReason: b.lot.returnReason, reportRef: b.lot.reportRef, podRef: b.lot.podRef,
        returnFor: f ? returnForOf(f) : null,
        parent: b.lot.parentLot?.lotNumber ?? null, packNo: b.lot.packNo, atBin: {},
      };
      row.lots.push(lot);
    }
    const boxed = boxedAt.get(`${b.lotId}:${b.locationId}`) ?? 0;
    lot.qty += q;
    lot.boxed += boxed;
    lot.atBin[b.location.code] = { qty: (lot.atBin[b.location.code]?.qty ?? 0) + q, boxed: (lot.atBin[b.location.code]?.boxed ?? 0) + boxed };
    if (!lot.bins.includes(b.location.code)) lot.bins.push(b.location.code);
  }
  return [...items.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export function returnForOf(f: {
  id: string; type: string; dueDate: Date; qty: number; shippedQty: number; customerRef: string | null;
  customerPo: { poNumber: string } | null; customer: { name: string }; fgItem: { code: string };
}): ReturnFor {
  const ref = f.customerPo?.poNumber ?? f.customerRef ?? "";
  return {
    id: f.id, type: f.type, ref: ref || (f.type === "FORECAST" ? "Forecast" : "Order"), customer: f.customer.name, part: f.fgItem.code,
    due: f.dueDate.toISOString().slice(0, 10), qty: f.qty, shipped: f.shippedQty, q: ref || f.fgItem.code,
  };
}

export interface StagingRow {
  packSize: number | null; make: string | null; supplierLotNo: string | null; poId: string | null; poNumber: string | null; grnNumber: string | null;
  balanceId: string; lotNumber: string; itemCode: string; itemName: string; category: string; uom: string; qty: number;
  qc: string; receivedAt: Date; locationCode: string; supplier: string | null; returnSource: string | null; reportRef: string | null; count: "OPEN" | "SUBMITTED" | null;
}

/** What is waiting in staging for a store: lots for QC, lots QA released for counting and storing, rejected lots to send back. */
export async function stagingFor(kind: StoreKind, db: Db = defaultDb): Promise<StagingRow[]> {
  const [rows, counts] = await Promise.all([
    db.stockBalance.findMany({
      where: { qty: { gt: 0 }, location: { type: "STAGING" } },
      include: { location: true, lot: { include: { item: true, grnLine: { select: { grn: { select: { grnNumber: true, po: { select: { id: true, poNumber: true, supplier: { select: { name: true } } } } } } } } } } },
      orderBy: { lot: { receivedAt: "asc" } },
    }),
    db.stockCount.findMany({ where: { status: { in: ["OPEN", "SUBMITTED"] }, location: { type: "STAGING" } }, select: { status: true, lines: { select: { lotId: true } } } }),
  ]);
  const countOf = new Map<string, "OPEN" | "SUBMITTED">();
  for (const c of counts) for (const l of c.lines) if (countOf.get(l.lotId) !== "SUBMITTED") countOf.set(l.lotId, c.status as "OPEN" | "SUBMITTED");
  return rows.filter((b) => storeOfCategory(b.lot.item.category) === kind).map((b) => ({
    balanceId: b.id, lotNumber: b.lot.lotNumber, itemCode: b.lot.item.code, itemName: b.lot.item.name, category: b.lot.item.category,
    uom: b.lot.item.uom, qty: Number(b.qty), qc: b.lot.qcStatus, receivedAt: b.lot.receivedAt, locationCode: b.location.code,
    supplier: b.lot.grnLine?.grn.po.supplier.name ?? null, returnSource: b.lot.returnSource, reportRef: b.lot.reportRef, count: countOf.get(b.lotId) ?? null,
    packSize: b.lot.item.packSize === null ? null : Number(b.lot.item.packSize), make: b.lot.make, supplierLotNo: b.lot.supplierLotNo,
    poId: b.lot.grnLine?.grn.po.id ?? null, poNumber: b.lot.grnLine?.grn.po.poNumber ?? null, grnNumber: b.lot.grnLine?.grn.grnNumber ?? null,
  }));
}

/** Lots in staging per store (waiting for QC, to count and store, or to send back): the numbers on the store tabs. */
export async function stagingCounts(db: Db = defaultDb): Promise<Record<StoreKind, number>> {
  const rows = await db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STAGING" } }, select: { lot: { select: { item: { select: { category: true } } } } } });
  const out: Record<StoreKind, number> = { RM: 0, CONSUMABLES: 0, PKG: 0, REGRIND: 0, WIP: 0, FG: 0 };
  for (const r of rows) out[storeOfCategory(r.lot.item.category)]++;
  return out;
}

/** Staging tasks across every store: lots waiting for QC, released lots to count and store, rejected lots to send back. */
export async function stagingTasks(db: Db = defaultDb) {
  const rows = await db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STAGING" } }, select: { lot: { select: { qcStatus: true } } } });
  const qc = rows.filter((r) => r.lot.qcStatus === "PENDING_QC").length;
  const store = rows.filter((r) => r.lot.qcStatus === "APPROVED" || r.lot.qcStatus === "DEVIATED").length;
  return { qc, store, rejected: rows.length - qc - store, total: rows.length };
}

// ───────── Issue slips with material still out ─────────

export interface OpenSlip {
  slipNumber: string; issuedAt: Date; requestNumber: string; machine: string | null;
  /** The planned job it was for (lib/job-materials.ts); null for an extra request and for slips from before requests had a job. */
  planSlotId: string | null; poNumbers: string[];
  lines: { lotNumber: string; itemCode: string; itemName: string; category: string; uom: string; issued: number; out: number; bags: string[] }[];
}

/** Issues from before slips had numbers are followed on their request. */
const slipOf = (l: { slipNumber: string | null; requestLine: { request: { requestNumber: string } } }) => l.slipNumber ?? l.requestLine.request.requestNumber;

/** Every issue of these lots, by issue id: what is still out (`left`: what it gave, less what was used and what came back) and what came back (`returned`). */
export async function leftOnIssues(lots: string[], db: Db = defaultDb): Promise<Map<string, { left: number; returned: number }>> {
  const lotIds = [...new Set(lots)];
  const [issued, used, returned] = await Promise.all([
    db.issueLine.findMany({ where: { lotId: { in: lotIds } }, orderBy: { issuedAt: "asc" }, select: { id: true, lotId: true, qty: true, slipNumber: true, requestLine: { select: { request: { select: { machineId: true, requestNumber: true } } } } } }),
    db.productionLotUse.findMany({ where: { lotId: { in: lotIds } }, select: { lotId: true, qty: true, booking: { select: { machineId: true } } } }),
    db.stockTransaction.findMany({ where: { lotId: { in: lotIds }, type: "RETURN", refType: MACHINE_RETURN }, select: { lotId: true, qty: true, refId: true } }),
  ]);
  const iss = Map.groupBy(issued, (r) => r.lotId), use = Map.groupBy(used, (r) => r.lotId), ret = Map.groupBy(returned, (r) => r.lotId);
  return new Map([...iss].flatMap(([id, rows]) => {
    const gave = rows.map((l) => ({ id: l.id, slip: slipOf(l), machineId: l.requestLine.request.machineId, qty: Number(l.qty) }));
    const back = (ret.get(id) ?? []).map((r) => ({ slip: r.refId, qty: Number(r.qty) }));
    const left = leftOut(gave, (use.get(id) ?? []).map((u) => ({ machineId: u.booking.machineId, qty: Number(u.qty) })), back), unreturned = leftOut(gave, [], back);
    return gave.map((g) => [g.id, { left: left.get(g.id)!, returned: r3(g.qty - unreturned.get(g.id)!) }] as const);
  }));
}

/**
 * Issue slips of the last two weeks with material still at the machines: what the slip gave, less what was used and what came back
 * (`leftOut` shares a lot's use over the slips it went out on). These are the slips to check for returns (the rest of a 25 kg sack, say).
 */
export async function openIssueSlips(db: Db = defaultDb, now = new Date()): Promise<OpenSlip[]> {
  const since = new Date(now.getTime() - 14 * DAY);
  const recent = await db.issueLine.findMany({
    where: { issuedAt: { gte: since }, lot: { item: { category: { not: "CONSUMABLE" } } } }, orderBy: { issuedAt: "desc" },
    include: { lot: { include: { item: true } }, requestLine: { select: { request: { select: { requestNumber: true, machineId: true, planSlotId: true, poNumbers: true } } } } },
  });
  if (recent.length === 0) return [];
  const [left, machines] = await Promise.all([leftOnIssues(recent.map((l) => l.lotId), db), db.machine.findMany({ select: { id: true, code: true } })]);
  const machineCode = new Map(machines.map((m) => [m.id, m.code]));

  const slips = new Map<string, OpenSlip>();
  for (const l of recent) {
    const key = slipOf(l), request = l.requestLine.request;
    const slip = slips.get(key) ?? slips.set(key, {
      slipNumber: key, issuedAt: l.issuedAt, requestNumber: request.requestNumber, planSlotId: request.planSlotId, poNumbers: request.poNumbers,
      machine: request.machineId ? machineCode.get(request.machineId) ?? null : null, lines: [],
    }).get(key)!;
    const same = slip.lines.find((x) => x.lotNumber === l.lot.lotNumber), out = left.get(l.id)?.left ?? 0;
    const bags = l.bagTag ? l.bagTag.split(", ") : [];
    if (same) { same.issued = r3(same.issued + Number(l.qty)); same.out = r3(same.out + out); same.bags.push(...bags.filter((b) => !same.bags.includes(b))); }
    else slip.lines.push({ lotNumber: l.lot.lotNumber, itemCode: l.lot.item.code, itemName: l.lot.item.name, category: l.lot.item.category, uom: l.lot.item.uom, issued: Number(l.qty), out, bags });
  }
  return [...slips.values()].filter((s) => s.lines.some((x) => x.out > 1e-9));
}

// ───────── In and out of a store ─────────

export interface StoreMove { id: string; at: Date; type: string; refType: string | null; refId: string | null; lotNumber: string; itemCode: string; uom: string; qty: number; bin: string; note: string | null }

/** The last movements in and out of a store's bins (the FG store's log: from WIP, packed, dispatched). */
export async function storeLog(kind: StoreKind, db: Db = defaultDb, take = 150): Promise<StoreMove[]> {
  const bins = (await db.location.findMany({ where: { type: "STORAGE" } })).filter((l) => storeOfLocation(l) === kind);
  const rows = await db.stockTransaction.findMany({
    where: { locationId: { in: bins.map((b) => b.id) } }, orderBy: { createdAt: "desc" }, take,
    include: { lot: { include: { item: true } }, location: true },
  });
  return rows.map((t) => ({
    id: t.id, at: t.createdAt, type: t.type, refType: t.refType, refId: t.refId, lotNumber: t.lot.lotNumber, itemCode: t.lot.item.code,
    uom: t.lot.item.uom, qty: Number(t.qty), bin: t.location?.code ?? "", note: t.note,
  }));
}

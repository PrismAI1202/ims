import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { issueOnSlip, issueStock } from "./inventory";
import { countAndStore, countAndStoreMany, stagingFor } from "./stores";
import { issueLotsOnSlip, mrSlips, returnsToCheck, slipToIssue } from "./issue-desk";
import { returnMaterial } from "./returns";

// The Issue desk and Count & label: packs split from a lot, several lots on one issue slip, regrind in a resin's blend capped by the
// BOM the machine runs, and the reasons logged when an issue leaves FIFO or the request.

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of [
    "PlanSlot", "BomLine", "Bom", "Mould", "Machine",
    "PoAmendment", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "EquivalentGrade", "EquivalentGroup",
    "StockCountLine", "StockCount", "IssueLine", "MaterialRequestLine", "MaterialRequest", "ProductionLotUse", "StockTransaction", "StockBalance",
    "FgBox", "Lot", "DemandLine", "Customer", "Supplier", "Location", "Warehouse", "Item", "AppSetting",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const loc = (code: string, rack: string, type: "STORAGE" | "STAGING" = "STORAGE", store?: "RM" | "REGRIND") =>
    db.location.create({ data: { code, rack, shelf: "01", bin: "01", type, store, warehouseId: wh.id } });
  const [stg, rm, rm2, rg] = [await loc("STG-01", "STG", "STAGING"), await loc("R1-01-01", "R1", "STORAGE", "RM"), await loc("R1-01-02", "R1", "STORAGE", "RM"), await loc("G1-01-01", "G1", "STORAGE", "REGRIND")];
  const resin = await db.item.create({ data: { code: "RM-PP", name: "PP resin", category: "RM_RESIN", uom: "KG", packSize: 25 } });
  const regrind = await db.item.create({ data: { code: "RG-PP", name: "PP regrind", category: "REGRIND", uom: "KG" } });
  const part = await db.item.create({ data: { code: "FG-1", name: "Cap", category: "FG", uom: "PCS" } });
  const machine = await db.machine.create({ data: { code: "M-01", name: "Press 1" } });
  const mould = await db.mould.create({ data: { code: "MD-1", name: "Cap mould", cavities: 4 } });
  await db.bom.create({ data: { fgItemId: part.id, mouldId: mould.id, partWeightG: 10, lines: { create: [{ itemId: resin.id, kind: "RESIN", pct: 100 }] },
    alternates: { create: [{ kind: "REGRIND", forItemId: resin.id, itemId: regrind.id, maxPct: 20 }] } } });
  ids = { stg: stg.id, rm: rm.id, rm2: rm2.id, rg: rg.id, resin: resin.id, regrind: regrind.id, part: part.id, machine: machine.id, mould: mould.id };
});

const lotIn = async (lotNumber: string, itemId: string, locationId: string, qty: number, extra: object = {}) => {
  const lot = await db.lot.create({ data: { lotNumber, itemId, supplierLotNo: "H1", receivedQty: qty, qcStatus: "APPROVED", ...extra } });
  await db.stockBalance.create({ data: { lotId: lot.id, locationId, qty } });
  return lot;
};
const request = (qty: number, machine = true) => db.materialRequest.create({
  data: { requestNumber: `MR-${Math.random().toString(36).slice(2, 7)}`, machineId: machine ? ids.machine : null, lines: { create: [{ itemId: ids.resin, qty }] } }, include: { lines: true },
});
const planToday = () => db.planSlot.create({ data: { machineId: ids.machine, startAt: new Date(Date.now() - 4 * 3_600_000), endAt: new Date(Date.now() + 8 * 3_600_000), kind: "JOB", mouldId: ids.mould, fgItemId: ids.part } });

describe("count & label into packs", () => {
  it("splits a counted lot into one child lot per pack, in the bin, with the ledger balanced", async () => {
    const parent = await lotIn("LOT-P", ids.resin, ids.stg, 90, { make: "Haldia", receivedAt: new Date("2026-12-01") });
    await db.stockTransaction.create({ data: { type: "GRN_IN", lotId: parent.id, locationId: ids.stg, qty: 90 } }); // as a GRN writes it
    const r = await countAndStore({ lotNumber: "LOT-P", countedQty: 90, toCode: "R1-01-01", packSize: 25 }, db);
    expect(r).toEqual({ lotNumber: "LOT-P", stored: true, difference: 0, packs: ["LOT-P-P01", "LOT-P-P02", "LOT-P-P03", "LOT-P-P04"] });
    const packs = await db.lot.findMany({ where: { parentLotId: parent.id }, orderBy: { packNo: "asc" }, include: { balances: true } });
    expect(packs.map((p) => [p.packNo, Number(p.receivedQty), Number(p.balances[0].qty), p.make])).toEqual([[1, 25, 25, "Haldia"], [2, 25, 25, "Haldia"], [3, 25, 25, "Haldia"], [4, 15, 15, "Haldia"]]);
    expect(packs.every((p) => p.receivedAt.getTime() === parent.receivedAt.getTime())).toBe(true);
    const left = await db.stockBalance.findMany({ where: { lotId: parent.id, qty: { gt: 0 } } });
    expect(left).toHaveLength(0);
    // Every movement is on the ledger: the parent's rows (received, put away, split) net to 0, the packs' to 90.
    const sum = async (where: object) => (await db.stockTransaction.findMany({ where })).reduce((a, t) => a + Number(t.qty), 0);
    expect(await sum({ lotId: parent.id })).toBe(0);
    expect(await sum({ lot: { parentLotId: parent.id } })).toBe(90);
    expect(await stagingFor("RM", db)).toHaveLength(0);
  });

  it("lets any pack of the same lot be issued: they are all the same age for FIFO", async () => {
    await lotIn("LOT-P", ids.resin, ids.stg, 50);
    await countAndStore({ lotNumber: "LOT-P", countedQty: 50, toCode: "R1-01-01", packSize: 25 }, db);
    const req = await request(25, false);
    await expect(issueStock({ requestLineId: req.lines[0].id, lotNumber: "LOT-P-P02", locationCode: "R1-01-01", qty: 25 }, db)).resolves.toBeTruthy();
  });

  it("stores several lots together, or none of them", async () => {
    await lotIn("LOT-1", ids.resin, ids.stg, 50);
    await lotIn("LOT-2", ids.resin, ids.stg, 10, { qcStatus: "PENDING_QC" });
    await expect(countAndStoreMany([
      { lotNumber: "LOT-1", countedQty: 50, toCode: "R1-01-01", packSize: 25 },
      { lotNumber: "LOT-2", countedQty: 10, toCode: "R1-01-01" },
    ], db)).rejects.toThrow(/waiting for QC/);
    expect(await db.lot.count({ where: { parentLotId: { not: null } } })).toBe(0);
    expect((await stagingFor("RM", db)).map((r) => r.lotNumber)).toEqual(["LOT-1", "LOT-2"]);
  });

  it("puts the reason for a count difference on the count", async () => {
    await lotIn("LOT-1", ids.resin, ids.stg, 50);
    const [r] = await countAndStoreMany([{ lotNumber: "LOT-1", countedQty: 48, toCode: "R1-01-01", reason: "Damaged in transit" }], db);
    expect(r).toMatchObject({ stored: true, difference: -2 });
    expect((await db.stockCount.findFirstOrThrow()).note).toBe("Store: Damaged in transit");
  });
});

describe("issue slip from several lots", () => {
  it("issues two lots on one slip, oldest first, and logs a reason for going over the request", async () => {
    await lotIn("LOT-OLD", ids.resin, ids.rm, 30, { receivedAt: new Date("2026-11-01") });
    await lotIn("LOT-NEW", ids.resin, ids.rm2, 100, { receivedAt: new Date("2026-12-01") });
    const req = await request(50, false);
    const line = req.lines[0].id;
    const pick = (lotNumber: string, locationCode: string, qty: number, varianceReason?: string) => ({ requestLineId: line, lotNumber, locationCode, qty, varianceReason });
    // 30 + 45 = 75 is more than 50 in whole sacks (50): needs a reason.
    await expect(issueOnSlip([pick("LOT-NEW", "R1-01-02", 45), pick("LOT-OLD", "R1-01-01", 30)], db)).rejects.toThrow(/Give a reason/);
    const { slipNumber } = await issueOnSlip([pick("LOT-NEW", "R1-01-02", 45, "Machine trial / setting"), pick("LOT-OLD", "R1-01-01", 30)], db);
    const issued = await db.issueLine.findMany({ include: { lot: true }, orderBy: { issuedAt: "asc" } });
    expect(issued.map((i) => [i.lot.lotNumber, Number(i.qty), i.slipNumber, i.varianceReason])).toEqual([
      ["LOT-OLD", 30, slipNumber, "Machine trial / setting"], ["LOT-NEW", 45, slipNumber, "Machine trial / setting"],
    ]);
    expect((await db.materialRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe("ISSUED");
  });
});

describe("regrind in the blend", () => {
  it("takes regrind on a resin line only as far as the BOM the machine runs today allows", async () => {
    await lotIn("LOT-R", ids.resin, ids.rm, 200);
    await lotIn("LOT-G", ids.regrind, ids.rg, 50);
    const req = await request(100);
    const line = req.lines[0].id;
    const pick = (lotNumber: string, locationCode: string, qty: number) => ({ requestLineId: line, lotNumber, locationCode, qty });
    // No job planned on the machine: regrind can't go on the line.
    await expect(issueOnSlip([pick("LOT-R", "R1-01-01", 75), pick("LOT-G", "G1-01-01", 25)], db)).rejects.toThrow(/no BOM that blends it/);
    await planToday();
    // The BOM blends 80 resin : 20 regrind, so regrind may be 20% of what goes out.
    await expect(issueOnSlip([pick("LOT-R", "R1-01-01", 75), pick("LOT-G", "G1-01-01", 25)], db)).rejects.toThrow(/25% of the blend.*allows 20%/);
    await issueOnSlip([pick("LOT-R", "R1-01-01", 80), pick("LOT-G", "G1-01-01", 20)], db);
    const out = await db.issueLine.findMany({ include: { lot: true } });
    expect(out.map((i) => [i.lot.lotNumber, Number(i.qty)]).sort()).toEqual([["LOT-G", 20], ["LOT-R", 80]]);
  });

  it("takes a stand-in only as far as the BOM allows, what went out before counted in", async () => {
    await lotIn("LOT-R", ids.resin, ids.rm, 200);
    const alt = await db.item.create({ data: { code: "RM-PP2", name: "PP other make", category: "RM_RESIN", uom: "KG" } }), sup = await db.supplier.create({ data: { code: "S2", name: "Maker 2" } });
    await lotIn("LOT-ALT", alt.id, ids.rm, 200);
    const group = await db.equivalentGroup.create({ data: { code: "EQ-1", name: "PP", itemId: ids.resin, spec: "" } });
    const grade = await db.equivalentGrade.create({ data: { groupId: group.id, gradeName: "PP2", supplierId: sup.id, itemId: alt.id, status: "APPROVED", autoApproved: true, priority: 10 } });
    const bom = await db.bom.findFirstOrThrow();
    const allow = await db.bomAlternate.create({ data: { bomId: bom.id, kind: "GRADE", forItemId: ids.resin, gradeId: grade.id, maxPct: 25 } });
    const req = await db.materialRequest.create({ data: { requestNumber: "MR-ALT", fgItemId: ids.part, lines: { create: [{ itemId: ids.resin, qty: 200 }] } }, include: { lines: true } });
    const pick = (lotNumber: string, qty: number) => ({ requestLineId: req.lines[0].id, lotNumber, locationCode: "R1-01-01", qty });
    expect((await slipToIssue(req.id, db))!.lines[0].standIn).toMatchObject({ share: 0.25, had: 0 });
    await expect(issueOnSlip([pick("LOT-R", 50), pick("LOT-ALT", 50)], db)).rejects.toThrow(/50% of it.*allows 25%/);
    await issueOnSlip([pick("LOT-R", 75), pick("LOT-ALT", 25)], db);
    await expect(issueStock(pick("LOT-ALT", 25), db)).rejects.toThrow(/allows 25%/); // 50 of 125
    await db.bomAlternate.update({ where: { id: allow.id }, data: { maxPct: null } }); // any amount
    await issueStock(pick("LOT-ALT", 25), db);
  });

  it("never takes regrind alone, outside one slip with its resin", async () => {
    await lotIn("LOT-G", ids.regrind, ids.rg, 50);
    await planToday();
    const req = await request(100);
    await expect(issueStock({ requestLineId: req.lines[0].id, lotNumber: "LOT-G", locationCode: "G1-01-01", qty: 20 }, db)).rejects.toThrow(/together with the resin/);
  });
});

describe("issuing by lot, bags optional", () => {
  it("offers a lot once per bin with its bags, issues scanned bags first, and shows the bag on Returns", async () => {
    await lotIn("LOT-B", ids.resin, ids.stg, 90, { receivedAt: new Date("2026-12-01") });
    await countAndStore({ lotNumber: "LOT-B", countedQty: 90, toCode: "R1-01-01", packSize: 25 }, db);
    const req = await request(20, false); // a whole bag of 25 goes out, so 5 come back
    const view = await slipToIssue(req.id, db);
    expect(view!.lines[0].lots.map((c) => [c.lotNumber, c.bin, c.available, c.bags.map((b) => b.lotNumber)]))
      .toEqual([["LOT-B", "R1-01-01", 90, ["LOT-B-P01", "LOT-B-P02", "LOT-B-P03", "LOT-B-P04"]]]);
    await expect(issueLotsOnSlip([{ requestLineId: req.lines[0].id, lotNumber: "LOT-B", locationCode: "R1-01-01", qty: 25, bags: ["LOT-X-P01"] }], db)).rejects.toThrow(/isn't a bag of lot LOT-B/);
    const { slipNumber } = await issueLotsOnSlip([{ requestLineId: req.lines[0].id, lotNumber: "LOT-B", locationCode: "R1-01-01", qty: 25, bags: ["LOT-B-P03"] }], db);
    const issued = await db.issueLine.findMany({ where: { slipNumber }, include: { lot: true } });
    expect(issued.map((l) => [l.lot.lotNumber, Number(l.qty), l.bagTag])).toEqual([["LOT-B-P03", 25, "LOT-B-P03"]]);
    expect((await returnsToCheck(db)).find((r) => r.slipNumber === slipNumber)?.bags).toEqual(["LOT-B-P03"]); // the bag the 5 come back in is named
  });

  it("spreads an unscanned quantity over the bags in order", async () => {
    await lotIn("LOT-C", ids.resin, ids.stg, 50);
    await countAndStore({ lotNumber: "LOT-C", countedQty: 50, toCode: "R1-01-01", packSize: 25 }, db);
    const req = await request(40, false);
    const { slipNumber } = await issueLotsOnSlip([{ requestLineId: req.lines[0].id, lotNumber: "LOT-C", locationCode: "R1-01-01", qty: 50, bags: [] }], db);
    const issued = await db.issueLine.findMany({ where: { slipNumber }, include: { lot: true }, orderBy: { lot: { packNo: "asc" } } });
    expect(issued.map((l) => [l.lot.lotNumber, Number(l.qty), l.bagTag])).toEqual([["LOT-C-P01", 25, null], ["LOT-C-P02", 25, null]]);
  });
});

describe("the Issue desk lists", () => {
  it("shows open MR slips with their stores and job, and the lots to issue from, regrind marked with its share", async () => {
    await lotIn("LOT-R", ids.resin, ids.rm, 200, { receivedAt: new Date("2026-11-01") });
    await lotIn("LOT-G", ids.regrind, ids.rg, 50);
    await planToday();
    const req = await request(60);
    await db.materialRequest.update({ where: { id: req.id }, data: { createdAt: new Date(Date.now() - 45 * 60_000) } });
    const [row] = await mrSlips(db);
    expect(row).toMatchObject({ id: req.id, status: "OPEN", machine: "M-01", job: "FG-1", late: true });
    expect(row.lines[0]).toMatchObject({ code: "RM-PP", store: "RM", qty: 60 });
    const slip = (await slipToIssue(req.id, db))!;
    expect(slip.lines[0]).toMatchObject({ remaining: 60, packSize: 25, regrind: { bomFor: "FG-1" } });
    expect(slip.lines[0].regrind!.share).toBeCloseTo(0.2);
    expect(slip.lines[0].lots.map((l) => [l.lotNumber, l.kind, l.bin])).toEqual([["LOT-R", "fifo", "R1-01-01"], ["LOT-G", "regrind", "G1-01-01"]]);
  });

  it("shows the job a slip was asked for from the machine plan, blends by that job's BOM, and leaves cancelled ones out", async () => {
    const tomorrow = await db.planSlot.create({ data: { machineId: ids.machine, startAt: new Date(Date.now() + 20 * 3_600_000), endAt: new Date(Date.now() + 30 * 3_600_000), kind: "JOB", mouldId: ids.mould, fgItemId: ids.part, qty: 1000 } });
    const [asked, dropped] = [await request(60), await request(10)];
    await db.materialRequest.update({ where: { id: asked.id }, data: { planSlotId: tomorrow.id, fgItemId: ids.part, poNumbers: ["PO-9"] } });
    await db.materialRequest.update({ where: { id: dropped.id }, data: { status: "CANCELLED" } });
    const rows = await mrSlips(db);
    expect(rows.map((r) => r.id)).toEqual([asked.id]);
    await db.materialRequest.update({ where: { id: asked.id }, data: { createdAt: new Date(Date.now() - 5 * 3_600_000) } });
    const old = await request(5, false);
    await db.materialRequest.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 90 * 86_400_000) } });
    expect((await mrSlips(db)).map((r) => [r.id, r.late])).toEqual([[asked.id, false], [old.id, true]]); // planned jobs first, not late before they start
    expect(rows[0].job).toMatch(/^RUN-\d+ · Cap · PO-9, starts /);
    expect((await slipToIssue(asked.id, db))!.lines[0].regrind).toMatchObject({ bomFor: "FG-1" }); // the job starts tomorrow; nothing runs now
    expect(await slipToIssue(dropped.id, db)).toBeNull();
  });

  it("says which items the store can't cover, and puts slips with nothing in stock after those it can act on", async () => {
    await lotIn("LOT-R", ids.resin, ids.rm, 40);
    await lotIn("LOT-HELD", ids.resin, ids.rm, 500, { qcStatus: "PENDING_QC" });
    const none = await db.materialRequest.create({ data: { requestNumber: "MR-RG", createdAt: new Date(Date.now() - 5 * 86_400_000), lines: { create: [{ itemId: ids.regrind, qty: 12 }] } } });
    const some = await request(60, false), all = await request(10, false);
    const rows = await mrSlips(db);
    expect(rows.map((r) => [r.id, r.supply, r.lines[0].have, r.lines[0].short])).toEqual([[some.id, "some", 40, 20], [all.id, "all", 40, 0], [none.id, "none", 0, 12]]);
    await issueOnSlip([{ requestLineId: some.lines[0].id, lotNumber: "LOT-R", locationCode: "R1-01-01", qty: 40 }], db);
    const after = new Map((await mrSlips(db)).map((r) => [r.id, r]));
    expect(after.get(some.id)).toMatchObject({ status: "PARTIAL", supply: "none", lines: [{ issued: 40, short: 20 }] });
  });

  it("never lets old part-issued slips hide a new request", async () => {
    await db.materialRequest.createMany({ data: Array.from({ length: 301 }, (_, i) => ({ requestNumber: `MR-OLD-${i}`, status: "PARTIAL" as const, createdAt: new Date(Date.now() - (10 + i) * 86_400_000) })) });
    await lotIn("LOT-R", ids.resin, ids.rm, 40);
    const fresh = await request(5, false);
    const rows = await mrSlips(db);
    expect(rows).toHaveLength(302);
    expect(rows[0].id).toBe(fresh.id); // nothing went out on it yet, so it comes before the part-issued ones
  });

  it("lists what is still out on an issue slip, with the bins of the store it goes back to, the one it came from first", async () => {
    await lotIn("LOT-R", ids.resin, ids.rm2, 200);
    const req = await request(60, false);
    await issueOnSlip([{ requestLineId: req.lines[0].id, lotNumber: "LOT-R", locationCode: "R1-01-02", qty: 75 }], db);
    const [r] = await returnsToCheck(db);
    expect(r).toMatchObject({ lotNumber: "LOT-R", itemCode: "RM-PP", store: "RM", issued: 75, returned: 0, out: 15, left: 75, from: "R1-01-02" });
    expect(r.bins.map((b) => b.code)).toEqual(["R1-01-02", "R1-01-01"]);
  });

  it("lists only what a job was given beyond its need, and what is left of that after a return", async () => {
    // 35 parts take 35 inserts and 7 cartons; the stores give 40 and 7
    const [insert, carton] = [await db.item.create({ data: { code: "BOP-1", name: "Insert", category: "BOP", uom: "NOS" } }), await db.item.create({ data: { code: "PKG-1", name: "Carton", category: "PACKAGING", uom: "NOS" } })];
    const bom = await db.bom.findFirstOrThrow({ where: { fgItemId: ids.part } });
    await db.bomLine.createMany({ data: [{ bomId: bom.id, itemId: insert.id, kind: "BOP", qtyPerPart: 1 }, { bomId: bom.id, itemId: carton.id, kind: "PACKAGING", qtyPerPart: 0.2, stage: "PACKING" }] });
    const slot = await planToday();
    await db.planSlot.update({ where: { id: slot.id }, data: { qty: 35 } });
    const mr = await db.materialRequest.create({ data: { requestNumber: "MR-JOB", machineId: ids.machine, planSlotId: slot.id, fgItemId: ids.part, parts: 35, jobQty: 35, lines: { create: [{ itemId: insert.id, qty: 40 }, { itemId: carton.id, qty: 7 }] } }, include: { lines: true } });
    const lots = [await lotIn("LOT-I", insert.id, ids.rm, 100), await lotIn("LOT-C", carton.id, ids.rm, 100)];
    await db.issueLine.createMany({ data: mr.lines.map((l) => ({ requestLineId: l.id, lotId: l.itemId === insert.id ? lots[0].id : lots[1].id, qty: l.qty, slipNumber: "IS-JOB" })) });
    const back = async () => (await returnsToCheck(db)).map((r) => [r.itemCode, r.issued, r.returned, r.out]);
    expect(await back()).toEqual([["BOP-1", 40, 0, 5]]);
    await returnMaterial({ lotNumber: "LOT-I", locationCode: "R1-01-01", qty: 3, slip: "IS-JOB" }, db);
    expect(await back()).toEqual([["BOP-1", 40, 3, 2]]);
    // Closed with nothing made: all of it comes back.
    await db.planSlot.update({ where: { id: slot.id }, data: { result: "NOT_DONE" } });
    expect((await back()).sort()).toEqual([["BOP-1", 40, 3, 37], ["PKG-1", 7, 0, 7]]);
  });
});

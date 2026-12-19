import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createGrn, createPurchaseOrder, issueOnSlip, issueStock } from "./inventory";
import { countAndStore, openIssueSlips, receiveReturn, sendForAssembly, sendToFg, stagingFor, storeHoldings } from "./stores";
import { defaultBin } from "./store-bins";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of [
    "PoAmendment", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "EquivalentGrade", "EquivalentGroup",
    "StockCountLine", "StockCount", "IssueLine", "MaterialRequestLine", "MaterialRequest", "ProductionLotUse", "StockTransaction", "StockBalance",
    "FgBox", "Lot", "DemandLine", "Customer", "Supplier", "Location", "Warehouse", "Item", "AppSetting",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const loc = (code: string, rack: string, type: "STORAGE" | "STAGING" = "STORAGE", store?: "RM" | "WIP" | "FG" | "REGRIND") =>
    db.location.create({ data: { code, rack, shelf: "01", bin: "01", type, store, warehouseId: wh.id } });
  const [stg, rm, wip, fg] = [await loc("STG-01", "STG", "STAGING"), await loc("R1-01-01", "R1", "STORAGE", "RM"), await loc("W1-01-01", "W1", "STORAGE", "WIP"), await loc("F1-01-01", "F1", "STORAGE", "FG")];
  await loc("G1-01-01", "G1", "STORAGE", "REGRIND");
  const resin = await db.item.create({ data: { code: "RM-PP", name: "PP resin", category: "RM_RESIN", uom: "KG", packSize: 25, reorderPoint: 10 } });
  const part = await db.item.create({ data: { code: "FG-1", name: "Cap", category: "FG", uom: "PCS" } });
  const regrind = await db.item.create({ data: { code: "RG-PP", name: "PP regrind", category: "REGRIND", uom: "KG" } });
  const sup = await db.supplier.create({ data: { code: "SUP", name: "Polymers Ltd", leadTimeDays: 7 } });
  const cust = await db.customer.create({ data: { code: "CUS", name: "Acme", segment: "NON_AUTOMOTIVE" } });
  const week = await db.demandLine.create({ data: { customerId: cust.id, fgItemId: part.id, dueDate: new Date(), qty: 100, type: "FIRM", customerRef: "CPO-7" } });
  ids = { stg: stg.id, rm: rm.id, wip: wip.id, fg: fg.id, resin: resin.id, part: part.id, regrind: regrind.id, sup: sup.id, week: week.id };
});

const lotIn = async (lotNumber: string, itemId: string, locationId: string, qty: number, extra: object = {}) => {
  const lot = await db.lot.create({ data: { lotNumber, itemId, supplierLotNo: "H1", receivedQty: qty, qcStatus: "APPROVED", ...extra } });
  await db.stockBalance.create({ data: { lotId: lot.id, locationId, qty } });
  return lot;
};

describe("issue slips", () => {
  it("issues whole sacks on one slip and expects the rest back", async () => {
    await lotIn("LOT-A", ids.resin, ids.rm, 200);
    const req = await db.materialRequest.create({ data: { requestNumber: "MR-1", lines: { create: [{ itemId: ids.resin, qty: 60 }] } }, include: { lines: true } });
    const line = req.lines[0].id;
    await expect(issueOnSlip([{ requestLineId: line, lotNumber: "LOT-A", locationCode: "R1-01-01", qty: 80 }], db)).rejects.toThrow(/75 in whole packs.*Give a reason/);
    const { slipNumber } = await issueOnSlip([{ requestLineId: line, lotNumber: "LOT-A", locationCode: "R1-01-01", qty: 75 }], db);
    expect(slipNumber).toMatch(/^IS-\d{6}-001$/);
    const ml = await db.materialRequestLine.findUniqueOrThrow({ where: { id: line }, include: { request: true } });
    expect(Number(ml.issuedQty)).toBe(60);
    expect(ml.request.status).toBe("ISSUED");
    const slips = await openIssueSlips(db);
    expect(slips).toHaveLength(1);
    expect(slips[0]).toMatchObject({ slipNumber, requestNumber: "MR-1" });
    expect(slips[0].lines[0]).toMatchObject({ lotNumber: "LOT-A", issued: 75, out: 75 });
  });

  it("gives a lone issue (the offline scanner) a slip of its own, numbered on", async () => {
    await lotIn("LOT-A", ids.resin, ids.rm, 200);
    const req = await db.materialRequest.create({ data: { requestNumber: "MR-1", lines: { create: [{ itemId: ids.resin, qty: 50 }] } }, include: { lines: true } });
    await issueStock({ requestLineId: req.lines[0].id, lotNumber: "LOT-A", locationCode: "R1-01-01", qty: 25 }, db);
    await issueStock({ requestLineId: req.lines[0].id, lotNumber: "LOT-A", locationCode: "R1-01-01", qty: 25 }, db);
    const slips = (await db.issueLine.findMany({ orderBy: { issuedAt: "asc" } })).map((l) => l.slipNumber!.slice(-3));
    expect(slips).toEqual(["001", "002"]);
  });

  it("won't issue an alternate grade QA hasn't approved", async () => {
    const po = await createPurchaseOrder({ supplierId: ids.sup, segment: "NON_AUTOMOTIVE", lines: [{ itemId: ids.resin, qty: 100 }] }, db);
    await createGrn({ poId: po.id, vehicleNumber: "V", invoiceNumber: "I", lines: [{ poLineId: po.lines[0].id, qty: 100, supplierLotNo: "H", make: "Haldia" }] }, db);
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: ids.resin } });
    expect(lot.make).toBe("Haldia");
    await db.lot.update({ where: { id: lot.id }, data: { qcStatus: "APPROVED" } });
    await db.stockBalance.updateMany({ where: { lotId: lot.id }, data: { locationId: ids.rm } });
    const group = await db.equivalentGroup.create({ data: { code: "EQ-PP", name: "PP", itemId: ids.resin } });
    const grade = await db.equivalentGrade.create({ data: { groupId: group.id, gradeName: "H110", supplierId: ids.sup, status: "PENDING_QA" } });
    const req = await db.materialRequest.create({ data: { requestNumber: "MR-1", lines: { create: [{ itemId: ids.resin, qty: 25 }] } }, include: { lines: true } });
    const issue = () => issueOnSlip([{ requestLineId: req.lines[0].id, lotNumber: lot.lotNumber, locationCode: "R1-01-01", qty: 25 }], db);
    await expect(issue()).rejects.toThrow(/hasn't approved/);
    await db.equivalentGrade.update({ where: { id: grade.id }, data: { status: "APPROVED" } });
    await expect(issue()).resolves.toMatchObject({ slipNumber: expect.any(String) });
  });
});

describe("count and store", () => {
  it("stores a lot whose count matches, in a bin of its own store", async () => {
    await lotIn("LOT-S", ids.resin, ids.stg, 100);
    await expect(countAndStore({ lotNumber: "LOT-S", countedQty: 100, toCode: "W1-01-01" }, db)).rejects.toThrow(/WIP store/);
    expect(await countAndStore({ lotNumber: "LOT-S", countedQty: 100, toCode: "R1-01-01" }, db)).toEqual({ lotNumber: "LOT-S", stored: true, difference: 0, packs: [] });
    const bal = await db.stockBalance.findMany({ where: { lot: { lotNumber: "LOT-S" }, qty: { gt: 0 } }, include: { location: true } });
    expect(bal.map((b) => [b.location.code, Number(b.qty)])).toEqual([["R1-01-01", 100]]);
    expect(await stagingFor("RM", db)).toHaveLength(0);
  });

  it("sends a difference for approval and keeps the lot in staging until it is decided", async () => {
    await lotIn("LOT-S", ids.resin, ids.stg, 100);
    expect(await countAndStore({ lotNumber: "LOT-S", countedQty: 98, toCode: "R1-01-01" }, db)).toEqual({ lotNumber: "LOT-S", stored: false, difference: -2, packs: [] });
    const count = await db.stockCount.findFirstOrThrow({ include: { lines: true } });
    expect(count.status).toBe("SUBMITTED");
    expect(Number(count.lines[0].countedQty)).toBe(98);
    await expect(countAndStore({ lotNumber: "LOT-S", countedQty: 98, toCode: "R1-01-01" }, db)).rejects.toThrow(/waiting for a decision/);
    expect((await stagingFor("RM", db))[0]).toMatchObject({ lotNumber: "LOT-S", count: "SUBMITTED" });
  });

  it("won't store what QA hasn't released", async () => {
    await lotIn("LOT-Q", ids.resin, ids.stg, 10, { qcStatus: "PENDING_QC" });
    await expect(countAndStore({ lotNumber: "LOT-Q", countedQty: 10, toCode: "R1-01-01" }, db)).rejects.toThrow(/waiting for QC/);
  });
});

describe("returns in", () => {
  it("needs the report, the POD from a customer, and the PO it was made for", async () => {
    const base = { itemId: ids.regrind, qty: 12, reason: "Short shots", returnForId: ids.week };
    await expect(receiveReturn({ ...base, source: "FINAL_QC" }, db)).rejects.toThrow(/QC report/);
    await expect(receiveReturn({ ...base, source: "CUSTOMER", reportRef: "NCR-1" }, db)).rejects.toThrow(/POD/);
    await expect(receiveReturn({ ...base, source: "PDI", reportRef: "R", returnForId: undefined }, db)).rejects.toThrow(/customer PO week/);
    await expect(receiveReturn({ ...base, itemId: ids.resin, source: "PDI", reportRef: "R" }, db)).rejects.toThrow(/Only regrind and BOPs/);
    const lot = await receiveReturn({ ...base, source: "CUSTOMER", reportRef: "NCR-1", podRef: "POD-9" }, db);
    expect(lot).toMatchObject({ qcStatus: "APPROVED", returnSource: "CUSTOMER", reportRef: "NCR-1", podRef: "POD-9", returnForId: ids.week });
    expect((await stagingFor("REGRIND", db))[0]).toMatchObject({ lotNumber: lot.lotNumber, returnSource: "CUSTOMER" });
    await countAndStore({ lotNumber: lot.lotNumber, countedQty: 12, toCode: "G1-01-01" }, db);
    const held = await storeHoldings("REGRIND", db);
    expect(held[0].lots[0].returnFor).toMatchObject({ ref: "CPO-7", customer: "Acme", part: "FG-1", qty: 100 });
  });
});

describe("WIP", () => {
  it("lands moulded parts in a WIP bin, then FG, then any bin", async () => {
    expect((await defaultBin(db, ["WIP", "FG"]))?.code).toBe("W1-01-01");
    await db.location.update({ where: { id: ids.wip }, data: { active: false } });
    expect((await defaultBin(db, ["WIP", "FG"]))?.code).toBe("F1-01-01");
  });

  it("sends parts to an FG bin, or out to assembly, never more than is unboxed", async () => {
    await lotIn("LOT-W", ids.part, ids.wip, 100);
    await expect(sendToFg({ lotNumber: "LOT-W", fromCode: "W1-01-01", toCode: "R1-01-01", qty: 10 }, db)).rejects.toThrow(/isn't an FG bin/);
    await expect(sendToFg({ lotNumber: "LOT-W", fromCode: "F1-01-01", toCode: "F1-01-01", qty: 10 }, db)).rejects.toThrow(/isn't a WIP bin/);
    await sendToFg({ lotNumber: "LOT-W", fromCode: "W1-01-01", toCode: "F1-01-01", qty: 60 }, db);
    await expect(sendForAssembly({ lotNumber: "LOT-W", fromCode: "W1-01-01", qty: 41 }, db)).rejects.toThrow(/Only 40/);
    await sendForAssembly({ lotNumber: "LOT-W", fromCode: "W1-01-01", qty: 30, note: "Line 2" }, db);
    expect((await storeHoldings("FG", db))[0].qty).toBe(60);
    expect((await storeHoldings("WIP", db))[0].qty).toBe(10);
    const t = await db.stockTransaction.findFirstOrThrow({ where: { refType: "ASSEMBLY" } });
    expect([t.type, Number(t.qty), t.note]).toEqual(["ISSUE", -30, "Line 2"]);
  });
});

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createGrn, createPurchaseOrder, issueOnSlip, issueStock } from "./inventory";
import { countAndStore, openIssueSlips, receiveReturn, sendToFg, stagingFor, storeHoldings } from "./stores";
import { atAssembly, backToWip, checkAssembly, sendForAssembly } from "./assembly";
import { consumableRows, saveDayCount } from "./consumables";
import { packBoxes } from "./fg";
import { pdiQueue } from "./pdi";
import { poTracker } from "./po-tracker";
import { stockByItem } from "./stock";
import { returnMaterial } from "./returns";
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
    expect(slips[0].lines[0]).toMatchObject({ lotNumber: "LOT-A", issued: 75, left: 75, out: 15 }); // 60 is what was asked for
  });

  it("gives a lone issue (the offline scanner) a slip of its own, numbered on", async () => {
    await lotIn("LOT-A", ids.resin, ids.rm, 200);
    const req = await db.materialRequest.create({ data: { requestNumber: "MR-1", lines: { create: [{ itemId: ids.resin, qty: 50 }] } }, include: { lines: true } });
    await issueStock({ requestLineId: req.lines[0].id, lotNumber: "LOT-A", locationCode: "R1-01-01", qty: 25 }, db);
    await issueStock({ requestLineId: req.lines[0].id, lotNumber: "LOT-A", locationCode: "R1-01-01", qty: 25 }, db);
    const slips = (await db.issueLine.findMany({ orderBy: { issuedAt: "asc" } })).map((l) => l.slipNumber!.slice(-3));
    expect(slips).toEqual(["001", "002"]);
  });

  it("lists only what went out beyond what was asked, and takes returns off it", async () => {
    await lotIn("LOT-A", ids.resin, ids.rm, 200);
    const req = await db.materialRequest.create({ data: { requestNumber: "MR-1", lines: { create: [{ itemId: ids.resin, qty: 110 }] } }, include: { lines: true } });
    const give = (qty: number) => issueOnSlip([{ requestLineId: req.lines[0].id, lotNumber: "LOT-A", locationCode: "R1-01-01", qty }], db);
    const a = await give(100), b = await give(25);
    const left = async () => Object.fromEntries((await openIssueSlips(db)).map((s) => [s.slipNumber, s.lines[0].out]));
    expect(await left()).toEqual({ [b.slipNumber]: 15 }); // the 15 over what was asked went out last, so slip a has nothing to give back
    await returnMaterial({ lotNumber: "LOT-A", locationCode: "R1-01-01", qty: 10, slip: b.slipNumber }, db);
    expect(await left()).toEqual({ [b.slipNumber]: 5 });
    await returnMaterial({ lotNumber: "LOT-A", locationCode: "R1-01-01", qty: 5, slip: a.slipNumber }, db);
    expect(await left()).toEqual({});
  });

  it("won't issue an alternate grade QA hasn't approved", async () => {
    await db.priceMaster.create({ data: { itemId: ids.resin, supplierId: ids.sup, price: 90 } });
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

  it("changes the stock to what was counted, with a reason, and stores that", async () => {
    await lotIn("LOT-S", ids.resin, ids.stg, 100);
    const count = (countedQty: number, reason?: string, packSize?: number) => countAndStore({ lotNumber: "LOT-S", countedQty, toCode: "R1-01-01", reason, packSize, userId: "store" }, db);
    await expect(count(98)).rejects.toThrow(/Say why/);
    expect(await count(98, "Short supplied by supplier", 50)).toEqual({ lotNumber: "LOT-S", stored: true, difference: -2, packs: ["LOT-S-P01", "LOT-S-P02"] });
    const bal = await db.stockBalance.findMany({ where: { qty: { gt: 0 } }, include: { location: true, lot: true }, orderBy: { lot: { lotNumber: "asc" } } });
    expect(bal.map((b) => [b.lot.lotNumber, b.location.code, Number(b.qty)])).toEqual([["LOT-S-P01", "R1-01-01", 50], ["LOT-S-P02", "R1-01-01", 48]]);
    expect(await db.stockCount.findFirstOrThrow()).toMatchObject({ status: "APPROVED", decidedById: "store", note: "Store: Short supplied by supplier" });
    const ledger = await db.stockTransaction.aggregate({ _sum: { qty: true }, where: { lot: { OR: [{ lotNumber: "LOT-S" }, { parentLot: { lotNumber: "LOT-S" } }] }, type: "ADJUST" } });
    expect(Number(ledger._sum.qty)).toBe(-2);
  });

  it("stores an excess too, and a lot counted as 0 leaves the stock", async () => {
    await lotIn("LOT-S", ids.resin, ids.stg, 100);
    await lotIn("LOT-T", ids.resin, ids.stg, 40);
    expect(await countAndStore({ lotNumber: "LOT-S", countedQty: 103, toCode: "R1-01-01", reason: "Excess supplied" }, db)).toMatchObject({ stored: true, difference: 3 });
    expect(await countAndStore({ lotNumber: "LOT-T", countedQty: 0, toCode: "R1-01-01", reason: "Not there" }, db)).toMatchObject({ stored: false, difference: -40 });
    const bal = await db.stockBalance.findMany({ where: { qty: { gt: 0 } }, include: { lot: true } });
    expect(bal.map((b) => [b.lot.lotNumber, Number(b.qty)])).toEqual([["LOT-S", 103]]);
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

/** The part's BOM adds a clip at assembly, so its lots go there from WIP. */
const addsClip = async () => {
  const clip = await db.item.create({ data: { code: "CLIP", name: "Clip", category: "BOP", uom: "NOS" } });
  const mould = await db.mould.upsert({ where: { code: "MLD-ST" }, update: {}, create: { code: "MLD-ST", name: "Cap", cavities: 1 } });
  await db.bom.create({ data: { fgItemId: ids.part, mouldId: mould.id, partWeightG: 10, lines: { create: [{ itemId: clip.id, kind: "BOP", qtyPerPart: 1, stage: "ASSEMBLY" }] } } });
};

describe("WIP", () => {
  it("lands moulded parts in a WIP bin, then FG, then any bin", async () => {
    expect((await defaultBin(db, ["WIP", "FG"]))?.code).toBe("W1-01-01");
    await db.location.update({ where: { id: ids.wip }, data: { active: false } });
    expect((await defaultBin(db, ["WIP", "FG"]))?.code).toBe("F1-01-01");
  });

  it("sends parts to an FG bin, or out to assembly when its BOM adds something there, never more than is unboxed", async () => {
    await lotIn("LOT-W", ids.part, ids.wip, 100);
    await expect(sendToFg({ lotNumber: "LOT-W", fromCode: "W1-01-01", toCode: "R1-01-01", qty: 10 }, db)).rejects.toThrow(/isn't an FG bin/);
    await expect(sendToFg({ lotNumber: "LOT-W", fromCode: "F1-01-01", toCode: "F1-01-01", qty: 10 }, db)).rejects.toThrow(/isn't a WIP bin/);
    await sendToFg({ lotNumber: "LOT-W", fromCode: "W1-01-01", toCode: "F1-01-01", qty: 60 }, db);
    await expect(sendForAssembly({ lotNumber: "LOT-W", fromCode: "W1-01-01", qty: 30 }, db)).rejects.toThrow(/Nothing is added/);
    await addsClip();
    await expect(sendToFg({ lotNumber: "LOT-W", fromCode: "W1-01-01", toCode: "F1-01-01", qty: 10 }, db)).rejects.toThrow(/assembled first.*Clip/);
    await expect(sendForAssembly({ lotNumber: "LOT-W", fromCode: "W1-01-01", qty: 41 }, db)).rejects.toThrow(/Only 40/);
    await sendForAssembly({ lotNumber: "LOT-W", fromCode: "W1-01-01", qty: 30, note: "Line 2" }, db);
    expect((await storeHoldings("FG", db))[0].qty).toBe(60);
    expect((await storeHoldings("WIP", db))[0].qty).toBe(10);
    expect(await atAssembly(db)).toMatchObject([{ lotNumber: "LOT-W", code: "FG-1", qty: 30, note: "Line 2" }]);
    // Still ours: the plan counts all 100, so nothing is made or bought twice.
    expect((await stockByItem(db)).find((r) => r.code === "FG-1")?.onHand).toBe(100);
  });

  it("shows packs of one lot as that lot and sends them together, pack by pack", async () => {
    const parent = await lotIn("LOT-P", ids.part, ids.wip, 0);
    for (const [no, qty] of [[1, 50], [2, 50], [3, 30]] as const) await lotIn(`LOT-P-P0${no}`, ids.part, ids.wip, qty, { parentLotId: parent.id, packNo: no });
    const lots = (await storeHoldings("WIP", db))[0].lots.filter((l) => l.parent === "LOT-P");
    expect(lots.map((l) => l.atBin["W1-01-01"].qty)).toEqual([50, 50, 30]);
    await expect(sendToFg({ lotNumbers: ["LOT-P-P01", "LOT-P-P02", "LOT-P-P03"], fromCode: "W1-01-01", toCode: "F1-01-01", qty: 131 }, db)).rejects.toThrow(/Only 130/);
    await sendToFg({ lotNumbers: ["LOT-P-P01", "LOT-P-P02", "LOT-P-P03"], fromCode: "W1-01-01", toCode: "F1-01-01", qty: 70 }, db);
    await addsClip();
    await sendForAssembly({ lotNumbers: ["LOT-P-P01", "LOT-P-P02", "LOT-P-P03"], fromCode: "W1-01-01", qty: 40 }, db);
    const left = (await storeHoldings("WIP", db))[0].lots.filter((l) => l.parent === "LOT-P").map((l) => [l.lotNumber, l.qty]);
    expect(left).toEqual([["LOT-P-P03", 20]]);
    expect((await storeHoldings("FG", db))[0].lots.map((l) => [l.lotNumber, l.qty])).toEqual([["LOT-P-P01", 50], ["LOT-P-P02", 20]]);
  });
});

describe("after assembly", () => {
  const out = async (qty: number, extra: object = { pdiStatus: "PENDING" }) => {
    await lotIn("LOT-W", ids.part, ids.wip, 100, { supplierLotNo: "PB-1", demandLineId: ids.week, ...extra });
    await addsClip();
    await sendForAssembly({ lotNumber: "LOT-W", fromCode: "W1-01-01", qty }, db);
  };

  it("counts parts as in WIP and at assembly, and as ready only once QA has passed them", async () => {
    await out(60);
    const po = async () => (await poTracker({}, db)).rows[0];
    expect(await po()).toMatchObject({ wip: 40, assembly: 60, qcPassed: 0, waitingQc: 0, notPlanned: 0 });
    await checkAssembly({ lotNumber: "LOT-W", good: 50, bad: 4, reason: "Cracked clip", toCode: "F1-01-01" }, db);
    expect(await po()).toMatchObject({ wip: 40, assembly: 6, qcPassed: 50, notPlanned: 4 });
  });

  it("gives the passed parts a lot of their own while the rest of the lot waits, and releases the lot when all of it is through", async () => {
    await out(100);
    const first = await checkAssembly({ lotNumber: "LOT-W", good: 30, bad: 0 }, db);
    expect(first).toMatchObject({ bin: "F1-01-01", left: 70 });
    expect(first.lotNumber).not.toBe("LOT-W");
    expect(await db.lot.findUniqueOrThrow({ where: { lotNumber: first.lotNumber } })).toMatchObject({ pdiStatus: "RELEASED", supplierLotNo: "PB-1", demandLineId: ids.week });
    expect(await db.lot.findUniqueOrThrow({ where: { lotNumber: "LOT-W" } })).toMatchObject({ pdiStatus: "PENDING" });
    expect(await pdiQueue(db)).toHaveLength(0); // what is at assembly is checked there, not in the final inspection list
    const last = await checkAssembly({ lotNumber: "LOT-W", good: 69, bad: 1, reason: "Scratched" }, db);
    expect(last).toEqual({ lotNumber: "LOT-W", bin: "F1-01-01", left: 0 });
    expect(await db.lot.findUniqueOrThrow({ where: { lotNumber: "LOT-W" } })).toMatchObject({ pdiStatus: "RELEASED" });
    const scrap = await db.stockTransaction.findFirstOrThrow({ where: { type: "SCRAP" } });
    expect([Number(scrap.qty), scrap.note]).toEqual([-1, "Scratched"]);
    expect((await stockByItem(db)).find((r) => r.code === "FG-1")?.onHand).toBe(99);
  });

  it("checks the figures, and lets a wrong send come back", async () => {
    await out(10);
    await expect(checkAssembly({ lotNumber: "LOT-W", good: 9, bad: 2, reason: "Bent" }, db)).rejects.toThrow(/Only 10/);
    await expect(checkAssembly({ lotNumber: "LOT-W", good: 8, bad: 2 }, db)).rejects.toThrow(/what is wrong/);
    await expect(checkAssembly({ lotNumber: "LOT-W", good: 8, bad: 0, toCode: "R1-01-01" }, db)).rejects.toThrow(/FG store/);
    expect(await backToWip({ lotNumber: "LOT-W" }, db)).toBe("10 in W1-01-01");
    expect((await storeHoldings("WIP", db))[0].qty).toBe(100);
  });

  it("won't pack from WIP or assembly, or send a held lot out", async () => {
    await out(10);
    const customerId = (await db.customer.findFirstOrThrow()).id;
    for (const binCode of ["W1-01-01", "ASSEMBLY"]) await expect(packBoxes({ lotNumber: "LOT-W", binCode, customerId, qtyPerBox: 5, boxCount: 1 }, db)).rejects.toThrow(/WIP store or at assembly/);
    await db.lot.updateMany({ data: { pdiStatus: "HOLD" } });
    await expect(sendForAssembly({ lotNumber: "LOT-W", fromCode: "W1-01-01", qty: 5 }, db)).rejects.toThrow(/on hold/);
  });
});

describe("consumables", () => {
  const DAY = 86_400_000, now = new Date("2026-12-20T13:00:00Z");
  const gloves = async (qty: number, extra: object = {}) => {
    const item = await db.item.create({ data: { code: "GLV", name: "Gloves", category: "CONSUMABLE", uom: "NOS", ...extra } });
    await lotIn("LOT-G1", item.id, ids.rm, qty / 2, { receivedAt: new Date(now.getTime() - 10 * DAY) });
    await lotIn("LOT-G2", item.id, ids.rm, qty / 2, { receivedAt: new Date(now.getTime() - 5 * DAY) });
    return item.id;
  };
  const row = async () => (await consumableRows(db, now))[0];

  it("takes what is missing as used, oldest stock first, and says when to restock", async () => {
    const itemId = await gloves(200);
    expect(await row()).toMatchObject({ inBins: 200, perDay: 0, lasts: null, order: 0, countedToday: false });
    await saveDayCount([{ itemId, counted: 80, seen: 200 }], undefined, db, now);
    // 120 used in 10 days = 12 a day; 80 lasts 6 days, less than a 7 day delivery and 3 spare days.
    expect(await row()).toMatchObject({ inBins: 80, perDay: 12, lasts: 6, countedToday: true });
    expect((await row()).order).toBe(364); // 12 a day for 37 days, less the 80 in stock
    const left = await db.stockBalance.findMany({ where: { lot: { itemId } }, include: { lot: true }, orderBy: { lot: { lotNumber: "asc" } } });
    expect(left.map((b) => Number(b.qty))).toEqual([0, 80]);
  });

  it("puts a wrong count right, but won't make up stock", async () => {
    const itemId = await gloves(100);
    await saveDayCount([{ itemId, counted: 9, seen: 100 }], undefined, db, now);
    await saveDayCount([{ itemId, counted: 90, seen: 9 }], undefined, db, now);
    expect(await row()).toMatchObject({ inBins: 90, perDay: 1 });
    await expect(saveDayCount([{ itemId, counted: 120, seen: 90 }], undefined, db, now)).rejects.toThrow(/20 NOS more GLV/);
    await expect(saveDayCount([{ itemId, counted: 50, seen: 100 }], undefined, db, now)).rejects.toThrow(/changed while you were counting/);
    expect((await row()).inBins).toBe(90); // nothing half saved
  });
});

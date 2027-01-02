import { PrismaClient } from "@prisma/client";
import { workOfReceiving } from "./work-counts";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { atAssembly, checkAssembly, finishAssembly, leaveAssembly, sendForAssembly, undoFinish } from "./assembly";
import { recordQc } from "./inventory";
import { bookProduction, saveBom } from "./production";
import { decideFirstQc, decidePdiCheck, finalQcQueue, firstQcQueue, iqcQueue, latestReports, pdiCheckQueue, pendingCounts, qcReports, returnRejectedLot, scrapRejectedLot } from "./quality";
import { reopenQc, whyNotReopen } from "./qc-edit";
import { customerDefects, productDefects, qualityKpis, supplierDefects, supplierIssues } from "./quality-home";
import { returnToVendor } from "./rtv";
import { approveScrap, splitPressRejects } from "./scrap";
import { setRule } from "./settings";
import { countAndStore, stagingFor } from "./stores";
import { boxSizeOf, packBoxes } from "./fg";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  const tables = (await db.$queryRawUnsafe<{ tablename: string }[]>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((t) => t.tablename).filter((t) => !["_prisma_migrations", "AccessRole"].includes(t));
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const loc = async (code: string, store: "RM" | "WIP" | "FG" | "REGRIND" | null, type: "STORAGE" | "STAGING" = "STORAGE") =>
    (await db.location.create({ data: { code, rack: code.slice(0, 2), shelf: "01", bin: "01", type, store, warehouseId: wh.id } })).id;
  const mk = async (code: string, category: string, extra: object = {}) => (await db.item.create({ data: { code, name: code, category: category as never, ...extra } })).id;
  ids = {
    stg: await loc("STG", null, "STAGING"), rm: await loc("R1-01-01", "RM"), wip: await loc("W1-01-01", "WIP"), fgBin: await loc("F1-01-01", "FG"), rgBin: await loc("G1-01-01", "REGRIND"),
    clip: await mk("FG-CLIP", "FG", { uom: "NOS" }), insert: await mk("FG-INS", "FG", { uom: "NOS" }), pp: await mk("RM-PP", "RM_RESIN", { polymerGrade: "PP" }),
    rg: await mk("RG-PP", "REGRIND", { polymerGrade: "PP" }), bop: await mk("INS", "BOP", { uom: "NOS" }),
    machine: (await db.machine.create({ data: { code: "IMM-1", name: "90T" } })).id, mould: (await db.mould.create({ data: { code: "MLD-1", name: "Clip", cavities: 4 } })).id,
    supplier: (await db.supplier.create({ data: { code: "SUP", name: "Polychem" } })).id, customer: (await db.customer.create({ data: { code: "APEX", name: "Apex", segment: "AUTOMOTIVE" } })).id,
  };
  await saveBom({ fgItemId: ids.clip, mouldId: ids.mould, partWeightG: 10, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }] }, db);
  await saveBom({ fgItemId: ids.insert, mouldId: ids.mould, partWeightG: 12, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }, { itemId: ids.bop, kind: "BOP", qtyPerPart: 1 }] }, db);
});
afterAll(() => db.$disconnect());

const book = async (item = ids.clip, good = 1000, rej = 0) => {
  const bom = await db.bom.findFirstOrThrow({ where: { fgItemId: item } });
  const r = await bookProduction({ bomId: bom.id, machineId: ids.machine, shift: "A", shots: 300, goodParts: good, rejectParts: rej }, db);
  return { ...r, lot: await db.lot.findUniqueOrThrow({ where: { id: r.fgLotId! } }) };
};
/** A bought lot in staging, received on a PO. */
const received = async (no: string, qty = 100) => {
  const po = await db.purchaseOrder.create({ data: { poNumber: `PO-${no}`, supplierId: ids.supplier, segment: "NON_AUTOMOTIVE", status: "APPROVED", lines: { create: [{ itemId: ids.pp, qty, price: 90 }] } }, include: { lines: true } });
  const grn = await db.grn.create({ data: { grnNumber: `GRN-${no}`, poId: po.id, lines: { create: [{ poLineId: po.lines[0].id }] } }, include: { lines: true } });
  const lot = await db.lot.create({ data: { lotNumber: no, itemId: ids.pp, supplierLotNo: `H-${no}`, receivedQty: qty, grnLineId: grn.lines[0].id } });
  await db.stockBalance.create({ data: { lotId: lot.id, locationId: ids.stg, qty } });
  return lot;
};
/** Clips take a badge at assembly, and the store has given production enough of them for `parts`. */
const badges = async (parts = 5000) => {
  const badge = await db.item.create({ data: { code: "BADGE", name: "Badge", category: "PACKAGING", uom: "NOS" } });
  const bom = await db.bom.findUniqueOrThrow({ where: { fgItemId: ids.clip } });
  await db.bomLine.create({ data: { bomId: bom.id, itemId: badge.id, kind: "PACKAGING", qtyPerPart: 1, stage: "ASSEMBLY" } });
  const lot = await db.lot.create({ data: { lotNumber: "L-BADGE", itemId: badge.id, supplierLotNo: "H-B", receivedQty: parts, qcStatus: "APPROVED" } });
  await db.materialRequest.create({ data: { requestNumber: "MR-B", status: "ISSUED", fgItemId: ids.clip, lines: { create: { itemId: badge.id, stage: "ASSEMBLY", qty: parts, issuedQty: parts, issues: { create: { lotId: lot.id, qty: parts, slipNumber: "IS-B" } } } } } });
};
const at = async (lotId: string, locationId: string) => Number((await db.stockBalance.findUnique({ where: { lotId_locationId: { lotId, locationId } } }))?.qty ?? 0);
/** Stock must always equal the sum of its ledger. Lots this file creates by hand have no receipt row, so only lots made by a service are checked. */
const ledger = async (lotId: string) => Number((await db.stockTransaction.aggregate({ where: { lotId }, _sum: { qty: true } }))._sum.qty ?? 0);

describe("First QC", () => {
  it("holds moulded parts in staging, then passes them to the store and reground parts to the regrind store", async () => {
    const { lot, booking } = await book();
    expect(lot.qcStatus).toBe("PENDING_QC");
    expect(await at(lot.id, ids.stg)).toBe(1000);
    expect(await firstQcQueue(db)).toMatchObject([{ key: lot.lotNumber, qty: 1000, from: "IMM-1 · shift A", ref: booking.bookingNumber }]);
    expect(await iqcQueue(db)).toEqual([]); // not bought material
    expect(await pdiCheckQueue(db)).toEqual([]); // nothing to inspect for dispatch yet

    const r = await decideFirstQc({ lotNumber: lot.lotNumber, regrind: 40, reason: "Short shots" }, db);
    expect(r).toMatchObject({ pass: 960, fail: 40 });
    expect(await db.lot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ qcStatus: "APPROVED" });
    expect([await at(lot.id, ids.stg), await ledger(lot.id)]).toEqual([960, 960]);
    expect((await stagingFor("WIP", db)).map((x) => [x.lotNumber, x.qc, x.qty])).toEqual([[lot.lotNumber, "APPROVED", 960]]);
    expect(await stagingFor("REGRIND", db)).toMatchObject([{ itemCode: "RG-PP", qty: 0.4, returnSource: "FIRST_QC", reportRef: r.report }]); // 40 x 10 g
    expect((await latestReports([lot.lotNumber], db)).get(lot.lotNumber)).toMatchObject({ stage: "FIRST_QC" });
    expect(await qcReports("FIRST_QC", {}, db)).toMatchObject([{ reportNumber: r.report, pass: 960, fail: 40, action: "REGRIND", remarks: "Short shots" }]);

    await countAndStore({ lotNumber: lot.lotNumber, toCode: "W1-01-01", countedQty: 960 }, db);
    expect(await at(lot.id, ids.wip)).toBe(960);
  });

  it("asks for a reason, won't fail more than there are, and decides a lot once", async () => {
    const { lot } = await book();
    const go = (x: object) => decideFirstQc({ lotNumber: lot.lotNumber, ...x }, db);
    await expect(go({ scrap: 5 })).rejects.toThrow(/what is wrong/);
    await expect(go({ regrind: 600, scrap: 401, reason: "Flash" })).rejects.toThrow(/Only 1,000/);
    await expect(go({ scrap: -1, reason: "Flash" })).rejects.toThrow(/whole numbers/);
    await expect(go({ scrap: 1001, reason: "Flash" })).rejects.toThrow(/Only 1,000/);
    await expect(go({ scrap: 1.5, reason: "Flash" })).rejects.toThrow(/whole number/);
    await go({});
    await expect(go({})).rejects.toThrow(/isn't waiting/);
  });

  it("won't regrind parts with their inserts still in, and changes nothing when it refuses", async () => {
    const { lot } = await book(ids.insert);
    await expect(decideFirstQc({ lotNumber: lot.lotNumber, regrind: 10, reason: "Flash" }, db)).rejects.toThrow(/Take 10 INS out/);
    expect([await at(lot.id, ids.stg), await db.qcInspection.count()]).toEqual([1000, 0]);
    await decideFirstQc({ lotNumber: lot.lotNumber, scrap: 1000, reason: "Wrong colour" }, db);
    expect(await db.lot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ qcStatus: "REJECTED" });
    expect(await at(lot.id, ids.stg)).toBe(0);
  });

  it("can't be decided under IQC, and lists press rejects with their decision in the same log", async () => {
    const { lot, booking } = await book(ids.clip, 900, 100);
    await expect(recordQc({ lotId: lot.id, decision: "APPROVED" }, db)).rejects.toThrow(/First QC/);
    expect((await firstQcQueue(db)).map((r) => r.kind)).toEqual(["inspect", "press"]);
    await approveScrap({ bookingId: booking.id, parts: 100, kind: "WASTE", note: "Flash" }, db);
    expect(await qcReports("FIRST_QC", {}, db)).toMatchObject([{ lotNumber: booking.bookingNumber, fail: 100, action: "SCRAP" }]);
  });

  it("splits failed parts and press rejects between regrind and scrap", async () => {
    const { lot, booking } = await book(ids.clip, 1000, 100);
    const r = await decideFirstQc({ lotNumber: lot.lotNumber, regrind: 30, scrap: 10, reason: "Short shots" }, db);
    expect(r).toMatchObject({ pass: 960, fail: 40, regrind: 30, scrap: 10 });
    expect([await at(lot.id, ids.stg), await ledger(lot.id)]).toEqual([960, 960]);
    expect(await stagingFor("REGRIND", db)).toMatchObject([{ qty: 0.3, reportRef: r.report }]); // only the 30 reground
    expect((await qcReports("FIRST_QC", {}, db))[0]).toMatchObject({ fail: 40, regrind: 30, scrap: 10, action: null });

    await expect(splitPressRejects({ bookingId: booking.id, regrind: 0, scrap: 0 }, db)).rejects.toThrow(/whole numbers/);
    await expect(splitPressRejects({ bookingId: booking.id, regrind: 60, scrap: 50 }, db)).rejects.toThrow(/Only 40/);
    expect(await db.scrapDisposition.count()).toBe(0); // the regrind half wasn't kept either
    expect(await splitPressRejects({ bookingId: booking.id, regrind: 60, scrap: 30 }, db)).toMatchObject({ left: 10 });
    expect((await productDefects(90, db))[0]).toMatchObject({ regrindParts: 90, scrapParts: 40 });
  });

  it("accepts some parts on deviation: the lot goes on with them, is packed, and the decision can be taken back", async () => {
    const { lot } = await book();
    const go = (x: object) => decideFirstQc({ lotNumber: lot.lotNumber, ...x }, db);
    await expect(go({ deviated: 50 })).rejects.toThrow(/what is off/);
    await expect(go({ deviated: 1.5, deviationNote: "Shade" })).rejects.toThrow(/whole number/);
    await expect(go({ deviated: 990, deviationNote: "Shade", scrap: 11, reason: "Flash" })).rejects.toThrow(/more than that/);
    expect(await db.qcInspection.count()).toBe(0);

    expect(await go({ deviated: 50, deviationNote: "Shade slightly light", scrap: 10, reason: "Flash" })).toMatchObject({ pass: 990, deviated: 50, fail: 10 });
    expect(await db.lot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ qcStatus: "DEVIATED" });
    const [report] = await qcReports("FIRST_QC", {}, db);
    expect(report).toMatchObject({ decision: "DEVIATED", pass: 990, deviated: 50, deviationNote: "Shade slightly light", fail: 10, remarks: "Flash" });

    await reopenQc({ stage: "FIRST_QC", id: report.id, press: false }, db);
    expect([await db.lot.findUniqueOrThrow({ where: { id: lot.id } }).then((l) => l.qcStatus), await at(lot.id, ids.stg)]).toEqual(["PENDING_QC", 1000]);
    await go({ deviated: 1000, deviationNote: "Shade slightly light" });
    await countAndStore({ lotNumber: lot.lotNumber, toCode: "F1-01-01", countedQty: 1000 }, db);
    const customer = await db.customer.create({ data: { code: "DEV", name: "Dev", segment: "NON_AUTOMOTIVE" } });
    expect(await packBoxes({ lotNumber: lot.lotNumber, binCode: "F1-01-01", customerId: customer.id, qtyPerBox: 100, boxCount: 2 }, db)).toHaveLength(2);
  });

  it("decides part of a lot: those parts become their own lot, the rest keeps waiting, and Edit QC takes back only them", async () => {
    const { lot, booking } = await book(), go = (x: object, lotNumber = lot.lotNumber) => decideFirstQc({ lotNumber, ...x }, db);
    await expect(go({ checked: 0 })).rejects.toThrow(/how many parts you checked/);
    await expect(go({ checked: 1001 })).rejects.toThrow(/Only 1,000/);
    await expect(go({ checked: 100, scrap: 101, reason: "Flash" })).rejects.toThrow(/Only 100/);
    expect([await db.lot.count({ where: { itemId: ids.clip } }), await at(lot.id, ids.stg)]).toEqual([1, 1000]); // a refusal leaves nothing behind

    const checks = [{ key: "flash", label: "No flash", ok: false }];
    const r = await go({ checked: 600, regrind: 10, scrap: 5, reason: "Flash", checks });
    expect(r).toMatchObject({ pass: 585, fail: 15, regrind: 10, scrap: 5, left: 400 });
    const part = await db.lot.findUniqueOrThrow({ where: { lotNumber: r.lotNumber } });
    expect(part).toMatchObject({ qcStatus: "APPROVED", supplierLotNo: booking.bookingNumber, pdiStatus: lot.pdiStatus });
    expect([await at(part.id, ids.stg), await ledger(part.id), await at(lot.id, ids.stg), await ledger(lot.id)]).toEqual([585, 585, 400, 400]);
    expect(await firstQcQueue(db)).toMatchObject([{ key: lot.lotNumber, qty: 400 }]);
    const [report] = await qcReports("FIRST_QC", {}, db);
    expect(report).toMatchObject({ lotNumber: r.lotNumber, pass: 585, fail: 15, checks });

    await reopenQc({ stage: "FIRST_QC", id: report.id, press: false }, db);
    expect([await at(part.id, ids.stg), await ledger(part.id), await at(lot.id, ids.stg)]).toEqual([600, 600, 400]);
    const waiting = (await firstQcQueue(db)).sort((a, b) => a.qty - b.qty);
    expect(waiting).toMatchObject([{ key: lot.lotNumber, qty: 400 }, { key: r.lotNumber, qty: 600, from: "IMM-1 · shift A", ref: booking.bookingNumber }]);
    expect((await go({}, r.lotNumber)).lotNumber).toBe(r.lotNumber);
    expect(await go({})).toMatchObject({ lotNumber: lot.lotNumber, pass: 400, left: 0 }); // the rest, whole, stays the same lot
  });

  it("is skipped when the plant rule is off", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book();
    expect([lot.qcStatus, await at(lot.id, ids.wip)]).toEqual(["APPROVED", 1000]);
  });
});

describe("Taking bought-out parts out before regrind", () => {
  const bopLots = async () => (await stagingFor("RM", db)).map((r) => [r.itemCode, r.qty, r.returnSource, r.reportRef]);
  /** FG-INS also takes two screws at assembly, which the store has given. */
  const screws = async (parts = 5000) => {
    const screw = await db.item.create({ data: { code: "SCR", name: "Screw", category: "BOP", uom: "NOS" } });
    const bom = await db.bom.findUniqueOrThrow({ where: { fgItemId: ids.insert } });
    await db.bomLine.create({ data: { bomId: bom.id, itemId: screw.id, kind: "BOP", qtyPerPart: 2, stage: "ASSEMBLY" } });
    const lot = await db.lot.create({ data: { lotNumber: "L-SCR", itemId: screw.id, supplierLotNo: "H-S", receivedQty: parts * 2, qcStatus: "APPROVED" } });
    await db.materialRequest.create({ data: { requestNumber: "MR-S", status: "ISSUED", fgItemId: ids.insert, lines: { create: { itemId: screw.id, stage: "ASSEMBLY", qty: parts * 2, issuedQty: parts * 2, issues: { create: { lotId: lot.id, qty: parts * 2, slipNumber: "IS-S" } } } } } });
    return screw.id;
  };

  it("at First QC: good inserts go to staging, the plastic to regrind, and only what is moulded in counts", async () => {
    await screws(); // fitted later, so not in the part yet
    const { lot, booking } = await book(ids.insert);
    const go = (bopsOut: Record<string, number>) => decideFirstQc({ lotNumber: lot.lotNumber, regrind: 10, scrap: 5, reason: "Flash", bopsOut }, db);
    await expect(go({})).rejects.toThrow(/how many of the 10 INS were extracted/);
    await expect(go({ [ids.bop]: 11 })).rejects.toThrow(/Only 10 INS are in 10 parts/);
    await expect(go({ [ids.bop]: 2.5 })).rejects.toThrow(/whole number/);
    expect([await at(lot.id, ids.stg), await db.qcInspection.count(), await db.bopRecovery.count()]).toEqual([1000, 0, 0]);
    const r = await go({ [ids.bop]: 8 });
    expect(await bopLots()).toEqual([["INS", 8, "FIRST_QC", r.report]]);
    expect(await stagingFor("REGRIND", db)).toMatchObject([{ itemCode: "RG-PP", qty: 0.12 }]); // 10 x 12 g of plastic
    expect((await qcReports("FIRST_QC", {}, db))[0]).toMatchObject({ regrind: 10, scrap: 5, bops: [{ code: "INS", good: 8, scrap: 2 }] });
    const ins = await db.lot.findFirstOrThrow({ where: { itemId: ids.bop } });
    expect([ins.supplierLotNo, ins.qcStatus, await ledger(ins.id)]).toEqual([booking.bookingNumber, "APPROVED", 8]);
    await countAndStore({ lotNumber: ins.lotNumber, toCode: "R1-01-01", countedQty: 8 }, db);
    expect(await at(ins.id, ids.rm)).toBe(8);
  });

  it("for press rejects, with none good: nothing comes back but the plastic", async () => {
    const { booking } = await book(ids.insert, 1000, 20);
    await expect(splitPressRejects({ bookingId: booking.id, regrind: 20, scrap: 0 }, db)).rejects.toThrow(/Take 20 INS out/);
    await splitPressRejects({ bookingId: booking.id, regrind: 20, scrap: 0, bopsOut: { [ids.bop]: 0 } }, db);
    expect(await bopLots()).toEqual([]);
    expect((await qcReports("FIRST_QC", {}, db))[0]).toMatchObject({ press: true, bops: [{ code: "INS", good: 0, scrap: 20, lot: null }] });
  });

  it("at Final QC and PDI: what was fitted at assembly has to come out too", async () => {
    await setRule("requireFirstQc", false, db);
    const screw = await screws(), { lot } = await book(ids.insert, 100), lotNumbers = [lot.lotNumber];
    await sendForAssembly({ lotNumbers, fromCode: "W1-01-01", qty: 100 }, db);
    await finishAssembly({ lotNumbers }, db);
    const check = (bopsOut: Record<string, number>) => checkAssembly({ lotNumber: lot.lotNumber, good: 90, bad: 10, badRegrind: 10, reason: "Cracked", finalQc: true, bopsOut }, db);
    await expect(check({ [ids.bop]: 10 })).rejects.toThrow(/20 SCR were extracted/);
    const r = await check({ [ids.bop]: 4, [screw]: 18 });
    expect((await bopLots()).sort()).toEqual([["INS", 4, "FINAL_QC", r.report], ["SCR", 18, "FINAL_QC", r.report]]);

    await leaveAssembly({ lotNumbers: [r.lotNumber], toCode: "F1-01-01" }, db);
    const boxes = await packBoxes({ lotNumber: r.lotNumber, binCode: "F1-01-01", customerId: ids.customer, qtyPerBox: 30, boxCount: 3 }, db);
    const pdi = (bopsOut?: Record<string, number>) => decidePdiCheck({ lotNumber: r.lotNumber, reason: "Scratched", boxes: [{ boxCode: boxes[0].boxCode, to: "REGRIND" }], sample: [boxes[0].boxCode], bopsOut }, db);
    await expect(pdi()).rejects.toThrow(/Take 30 INS and 60 SCR out/);
    expect(await db.fgBox.count({ where: { status: "IN_STOCK" } })).toBe(3);
    const p = await pdi({ [ids.bop]: 30, [screw]: 60 });
    expect((await bopLots()).filter((x) => x[3] === p.report).sort()).toEqual([["INS", 30, "PDI", p.report], ["SCR", 60, "PDI", p.report]]);
  });

  it("scraps a part an insert is stuck in, keeps what came out good, and says so on the report", async () => {
    const { lot, booking } = await book(ids.insert, 1000, 5), key = ids.bop;
    const go = (parts: number, good = 7) => decideFirstQc({ lotNumber: lot.lotNumber, regrind: 10, scrap: 5, reason: "Flash", bopsOut: { [key]: good }, stuck: { parts, items: { [key]: 2 } } }, db);
    await expect(go(1)).rejects.toThrow(/at least 2 parts/);
    await expect(go(2, 9)).rejects.toThrow(/Only 10 INS/);
    const r = await go(2);
    expect(r).toMatchObject({ pass: 985, fail: 15, regrind: 8, scrap: 7 });
    expect(await stagingFor("REGRIND", db)).toMatchObject([{ qty: 0.096 }]); // 8 x 12 g
    expect((await qcReports("FIRST_QC", {}, db))[0]).toMatchObject({ regrind: 8, scrap: 7, remarks: "Flash. 2 parts scrapped whole: 2 INS couldn't be taken out", bops: [{ good: 7, scrap: 3 }] });

    // Every press reject has one stuck: nothing is reground, and what came out of them is still kept.
    const p = await splitPressRejects({ bookingId: booking.id, regrind: 2, scrap: 1, note: "Short", bopsOut: { [key]: 0 }, stuck: { parts: 2, items: { [key]: 2 } } }, db);
    expect(p).toEqual({ regrind: 0, scrap: 3, left: 2 });
    expect((await stagingFor("REGRIND", db)).length).toBe(1);
    expect((await qcReports("FIRST_QC", {}, db)).find((x) => x.press)).toMatchObject({ regrind: 0, scrap: 3, bops: [{ good: 0, scrap: 2 }] });

    await reopenQc({ stage: "FIRST_QC", id: (await qcReports("FIRST_QC", { id: r.report }, db))[0].id, press: false }, db);
    expect([await at(lot.id, ids.stg), await bopLots()]).toEqual([1000, []]);
  });

  it("editing the QC takes them back, unless the store has them already", async () => {
    const { lot } = await book(ids.insert);
    const one = await decideFirstQc({ lotNumber: lot.lotNumber, regrind: 10, reason: "Flash", bopsOut: { [ids.bop]: 8 } }, db);
    const id = async (no: string) => (await qcReports("FIRST_QC", { id: no }, db))[0].id;
    await reopenQc({ stage: "FIRST_QC", id: await id(one.report), press: false }, db);
    expect([await bopLots(), await stagingFor("REGRIND", db), await at(lot.id, ids.stg)]).toEqual([[], [], 1000]);
    const two = await decideFirstQc({ lotNumber: lot.lotNumber, regrind: 10, reason: "Flash", bopsOut: { [ids.bop]: 9 } }, db);
    const ins = await db.lot.findFirstOrThrow({ where: { itemId: ids.bop, reportRef: two.report } });
    await countAndStore({ lotNumber: ins.lotNumber, toCode: "R1-01-01", countedQty: 9 }, db);
    expect(await whyNotReopen({ stage: "FIRST_QC", id: await id(two.report), press: false }, db)).toMatch(/already handled the parts taken out/);
  });

  it("keeps the regrind of two colours of one resin apart when the app adds the items", async () => {
    await db.item.update({ where: { id: ids.rg }, data: { active: false } });
    const mb = (await db.item.create({ data: { code: "MB-RED", name: "Red", category: "RM_MASTERBATCH" } })).id;
    await saveBom({ fgItemId: ids.insert, mouldId: ids.mould, partWeightG: 12, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 97 }, { itemId: mb, kind: "MASTERBATCH", pct: 3 }] }, db);
    for (const item of [ids.clip, ids.insert, ids.clip]) {
      const { lot } = await book(item, 100);
      await decideFirstQc({ lotNumber: lot.lotNumber, regrind: 100, reason: "Flash" }, db);
    }
    expect((await stagingFor("REGRIND", db)).map((r) => r.itemCode).sort()).toEqual(["RG-RM-PP", "RG-RM-PP", "RG-RM-PP-MB-RED"]);
  });
});

/** Only lots QA has passed can be packed, so boxes reach PDI when a released lot is stopped again: pack while released, then back to waiting. */
/** Boxes packed before PDI. Packing used to need PDI first; it no longer does, so this only packs (kept for the tests that use it). */
async function packedThenStopped<T>(lotId: string, pack: () => Promise<T>): Promise<T> {
  await db.lot.update({ where: { id: lotId }, data: { pdiStatus: "RELEASED" } });
  const boxes = await pack();
  await db.lot.update({ where: { id: lotId }, data: { pdiStatus: "PENDING" } });
  return boxes;
}

describe("Final QC and PDI", () => {
  it("keeps parts that pass after assembly there, released, for the store to put in WIP or FG, and regrinds the rest", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book();
    await badges();
    await sendForAssembly({ lotNumber: lot.lotNumber, fromCode: "W1-01-01", qty: 1000 }, db);
    await finishAssembly({ lotNumbers: [lot.lotNumber] }, db);
    const r = await checkAssembly({ lotNumber: lot.lotNumber, good: 590, bad: 10, reason: "Cracked", badRegrind: 10, finalQc: true }, db);
    expect(r).toMatchObject({ bin: "ASSEMBLY", left: 400 });
    expect(r.lotNumber).not.toBe(lot.lotNumber);
    expect(await stagingFor("WIP", db)).toEqual([]);
    expect((await atAssembly(db)).map((x) => [x.lotNumber, x.qty, x.passed]).sort()).toEqual([[lot.lotNumber, 400, false], [r.lotNumber, 590, true]].sort());
    expect((await finalQcQueue(db)).map((x) => x.lotNumber)).toEqual([lot.lotNumber]);
    expect(await stagingFor("REGRIND", db)).toMatchObject([{ qty: 0.1, returnSource: "FINAL_QC", reportRef: r.report }]);
    expect(await qcReports("FINAL_QC", {}, db)).toMatchObject([{ lotNumber: r.lotNumber, pass: 590, fail: 10 }]);
    await expect(leaveAssembly({ lotNumbers: [lot.lotNumber], toCode: "F1-01-01" }, db)).rejects.toThrow(/hasn't checked/);
    await expect(leaveAssembly({ lotNumbers: [r.lotNumber], to: [{ code: "F1-01-01", qty: 400 }, { code: "W1-01-01", qty: 191 }] }, db)).rejects.toThrow(/Only 590/);
    expect(await leaveAssembly({ lotNumbers: [r.lotNumber], to: [{ code: "F1-01-01", qty: 400 }, { code: "W1-01-01", qty: 190 }] }, db)).toBe("400 in F1-01-01 and 190 in W1-01-01");
    expect(await leaveAssembly({ lotNumbers: [lot.lotNumber], toCode: "W1-01-01" }, db)).toBe("400 in W1-01-01");
    expect(await at((await db.lot.findUniqueOrThrow({ where: { lotNumber: r.lotNumber } })).id, ids.fgBin)).toBe(400);
    expect(await atAssembly(db)).toEqual([]);
  });

  it("accepts parts on deviation at Final QC: only the lot that passed is marked, and Edit QC puts its status back", async () => {
    const { lot } = await book();
    await badges();
    await decideFirstQc({ lotNumber: lot.lotNumber }, db);
    await countAndStore({ lotNumber: lot.lotNumber, toCode: "W1-01-01", countedQty: 1000 }, db);
    await sendForAssembly({ lotNumber: lot.lotNumber, fromCode: "W1-01-01", qty: 1000 }, db);
    await finishAssembly({ lotNumbers: [lot.lotNumber] }, db);
    const check = (x: object) => checkAssembly({ lotNumber: lot.lotNumber, good: 1000, bad: 0, finalQc: true, ...x }, db);
    const status = async (lotNumber: string) => (await db.lot.findUniqueOrThrow({ where: { lotNumber } })).qcStatus;
    await expect(check({ deviated: 5 })).rejects.toThrow(/what is off/);
    await expect(check({ good: 90, bad: 10, reason: "Cracked", deviated: 91, deviationNote: "Shade" })).rejects.toThrow(/more than that/);

    // Part of the lot: the good ones get a lot of their own, and the rest isn't touched.
    const checks = [{ key: "fit", label: "Fixture fit", ok: true }];
    const part = await check({ good: 600, deviated: 20, deviationNote: "Clip slightly loose", checks });
    expect((await qcReports("FINAL_QC", {}, db))[0].checks).toEqual(checks);
    expect([part.lotNumber === lot.lotNumber, await status(part.lotNumber), await status(lot.lotNumber)]).toEqual([false, "DEVIATED", "APPROVED"]);
    // The rest, whole: the lot itself is marked, and is as before once the decision is taken back.
    const rest = await check({ good: 400, deviated: 400, deviationNote: "Clip slightly loose" });
    expect([rest.lotNumber, await status(lot.lotNumber)]).toEqual([lot.lotNumber, "DEVIATED"]);
    const report = (await qcReports("FINAL_QC", {}, db)).find((r) => r.lotNumber === lot.lotNumber)!;
    expect(report).toMatchObject({ decision: "DEVIATED", pass: 400, deviated: 400, deviationNote: "Clip slightly loose" });
    await reopenQc({ stage: "FINAL_QC", id: report.id, press: false }, db);
    expect(await status(lot.lotNumber)).toBe("APPROVED");
  });

  it("accepts parts on deviation at PDI, and Edit QC puts the lot back as it was", async () => {
    const { lot } = await book();
    await decideFirstQc({ lotNumber: lot.lotNumber }, db);
    await countAndStore({ lotNumber: lot.lotNumber, toCode: "F1-01-01", countedQty: 1000 }, db);
    const now = () => db.lot.findUniqueOrThrow({ where: { id: lot.id } });
    await expect(decidePdiCheck({ lotNumber: lot.lotNumber, deviated: 995, deviationNote: "Shade", scrap: 10, reason: "Flash" }, db)).rejects.toThrow(/more than that/);
    await decidePdiCheck({ lotNumber: lot.lotNumber, deviated: 30, deviationNote: "Light scratches", scrap: 10, reason: "Flash" }, db);
    expect(await now()).toMatchObject({ qcStatus: "DEVIATED", pdiStatus: "RELEASED", pdiNote: "30 accepted on deviation: Light scratches. Flash" });
    const [report] = await qcReports("PDI", {}, db);
    expect(report).toMatchObject({ decision: "DEVIATED", pass: 990, deviated: 30, fail: 10 });
    await reopenQc({ stage: "PDI", id: report.id, press: false }, db);
    expect(await now()).toMatchObject({ qcStatus: "APPROVED", pdiStatus: "PENDING" });
  });

  it("gives QA only the parts that are marked as assembled", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book(), lotNumbers = [lot.lotNumber];
    await badges();
    await sendForAssembly({ lotNumbers, fromCode: "W1-01-01", qty: 1000 }, db);
    expect(await finalQcQueue(db)).toEqual([]);
    const check = (good: number) => checkAssembly({ lotNumber: lot.lotNumber, good, bad: 0, finalQc: true }, db);
    await expect(check(100)).rejects.toThrow(/still being assembled/);
    await expect(finishAssembly({ lotNumbers, qty: 1001 }, db)).rejects.toThrow(/Only 1000/);
    await finishAssembly({ lotNumbers, qty: 600 }, db);
    expect(await finalQcQueue(db)).toMatchObject([{ qty: 600 }]);
    await undoFinish(lotNumbers, db);
    expect(await finalQcQueue(db)).toEqual([]);
    await finishAssembly({ lotNumbers, qty: 600 }, db);
    await expect(check(601)).rejects.toThrow(/Only 600/);
    await check(500);
    expect(await finalQcQueue(db)).toMatchObject([{ lotNumber: lot.lotNumber, qty: 100 }]);
    await leaveAssembly({ lotNumbers, toCode: "W1-01-01", qty: 450 }, db); // the 400 not finished go first
    expect(await finalQcQueue(db)).toMatchObject([{ qty: 50 }]);
    await expect(finishAssembly({ lotNumbers }, db)).rejects.toThrow(/already marked/);
  });

  it("lists packs of one lot at assembly as that lot, and checks them as one", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book();
    // Packs as Count & label used to split moulded parts: 400 + 400 + 200, the lot itself left empty.
    await db.stockBalance.updateMany({ where: { lotId: lot.id }, data: { qty: 0 } });
    const packs: string[] = [];
    for (const [no, qty] of [[1, 400], [2, 400], [3, 200]] as const) {
      const p = await db.lot.create({ data: { lotNumber: `${lot.lotNumber}-P0${no}`, itemId: lot.itemId, parentLotId: lot.id, packNo: no, supplierLotNo: lot.supplierLotNo, receivedQty: qty, qcStatus: lot.qcStatus, pdiStatus: lot.pdiStatus } });
      await db.stockBalance.create({ data: { lotId: p.id, locationId: ids.wip, qty } });
      packs.push(p.lotNumber);
    }
    await badges();
    await sendForAssembly({ lotNumbers: packs, fromCode: "W1-01-01", qty: 1000 }, db);
    expect(await finishAssembly({ lotNumbers: packs, qty: 500 }, db)).toBe(500); // packs in their order
    expect((await atAssembly(db)).map((x) => x.assembled).sort((a, b) => a - b)).toEqual([0, 100, 400]);
    await finishAssembly({ lotNumbers: packs }, db);
    expect((await finalQcQueue(db)).map((r) => [r.lotNumber, r.qty, r.status])).toEqual([[lot.lotNumber, 1000, "Assembled, 3 packs"]]);
    expect((await pendingCounts(db)).FINAL_QC).toBe(1);
    const r = await checkAssembly({ lotNumber: lot.lotNumber, good: 995, bad: 5, reason: "Cracked", finalQc: true }, db);
    expect(r).toMatchObject({ lotNumber: lot.lotNumber, left: 0 });
    expect((await atAssembly(db)).map((x) => [x.lotNumber, x.qty, x.passed])).toEqual([[lot.lotNumber, 995, true]]);
    expect(await finalQcQueue(db)).toEqual([]);
  });

  it("releases finished goods where they are, and takes failed parts only from loose ones", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book();
    expect(await pdiCheckQueue(db)).toEqual([]); // still in WIP
    await db.stockBalance.updateMany({ where: { lotId: lot.id }, data: { locationId: ids.fgBin } });
    expect(await pdiCheckQueue(db)).toMatchObject([{ key: lot.lotNumber, qty: 1000, from: "F1-01-01" }]);
    const pack = () => packBoxes({ lotNumber: lot.lotNumber, binCode: "F1-01-01", customerId: ids.customer, qtyPerBox: 100, boxCount: 9 }, db);
    await packedThenStopped(lot.id, pack);
    await expect(decidePdiCheck({ lotNumber: lot.lotNumber, scrap: 101, reason: "Scratched" }, db)).rejects.toThrow(/Only 100 parts/);
    const r = await decidePdiCheck({ lotNumber: lot.lotNumber, scrap: 20, reason: "Scratched" }, db);
    expect(r).toMatchObject({ pass: 980, fail: 20 });
    expect(await db.lot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ pdiStatus: "RELEASED" });
    expect(await at(lot.id, ids.fgBin)).toBe(980);
    await expect(decidePdiCheck({ lotNumber: lot.lotNumber }, db)).rejects.toThrow(/isn't waiting/);
  });
});

describe("Boxes at PDI", () => {
  it("passes a whole lot on a sample of its boxes, packs and all, or holds it", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book();
    // Two packs of the lot in the FG store, the lot itself empty, all packed before PDI.
    await db.stockBalance.updateMany({ where: { lotId: lot.id }, data: { qty: 0 } });
    const packs = [];
    for (const no of [1, 2]) {
      const p = await db.lot.create({ data: { lotNumber: `${lot.lotNumber}-P0${no}`, itemId: lot.itemId, parentLotId: lot.id, packNo: no, supplierLotNo: lot.supplierLotNo, receivedQty: 500, qcStatus: "APPROVED", pdiStatus: "PENDING" } });
      await db.stockBalance.create({ data: { lotId: p.id, locationId: ids.fgBin, qty: 500 } });
      packs.push(p);
    }
    const boxes = [];
    for (const p of packs) boxes.push(...await packBoxes({ lotNumber: p.lotNumber, binCode: "F1-01-01", customerId: ids.customer, qtyPerBox: 100, boxCount: 5 }, db));
    expect((await pdiCheckQueue(db)).map((r) => [r.lotNumber, r.qty, r.status])).toEqual([[lot.lotNumber, 1000, "10 boxes to sample"]]);

    await expect(decidePdiCheck({ lotNumber: lot.lotNumber, hold: true, reason: "" }, db)).rejects.toThrow(/why the lot is held/);
    await decidePdiCheck({ lotNumber: lot.lotNumber, hold: true, reason: "Flash on the clip" }, db);
    expect(await db.lot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ pdiStatus: "HOLD", pdiNote: "Held at PDI: Flash on the clip" });
    expect(await db.fgBox.count({ where: { lotId: lot.id, status: "IN_STOCK" } })).toBe(10); // the packs joined the lot, boxes and all
    expect(await pdiCheckQueue(db)).toMatchObject([{ lotNumber: lot.lotNumber, status: "On hold" }]);

    const sample = [boxes[0].boxCode, boxes[5].boxCode, boxes[9].boxCode];
    await expect(decidePdiCheck({ lotNumber: lot.lotNumber, sample: [] }, db)).rejects.toThrow(/Tick the boxes/);
    await expect(decidePdiCheck({ lotNumber: lot.lotNumber, sample, boxes: [{ boxCode: boxes[2].boxCode, to: "SCRAP" }], reason: "Bent" }, db)).rejects.toThrow(/isn't in the sample/);
    const r = await decidePdiCheck({ lotNumber: lot.lotNumber, sample, boxes: [{ boxCode: boxes[9].boxCode, to: "SCRAP" }], reason: "Bent" }, db);
    expect(r).toMatchObject({ pass: 900, fail: 100, sampled: 3, boxes: 9 });
    expect(await db.lot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ pdiStatus: "RELEASED", pdiNote: "Sampled 3 of 10 boxes. Bent" });
    expect(await pdiCheckQueue(db)).toEqual([]);
  });


  it("fails whole boxes, and opens one to fail some of its parts", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book();
    await db.stockBalance.updateMany({ where: { lotId: lot.id }, data: { locationId: ids.fgBin } });
    expect(await boxSizeOf(ids.clip, db)).toBeNull();
    const pack = (qtyPerBox: number, boxCount: number) => packBoxes({ lotNumber: lot.lotNumber, binCode: "F1-01-01", customerId: ids.customer, qtyPerBox, boxCount }, db);
    const [a, b, c] = await packedThenStopped(lot.id, async () => { const four = await pack(200, 4); await pack(150, 1); return four; }); // 50 left loose
    expect(await boxSizeOf(ids.clip, db)).toEqual({ qty: 200, from: "packed" });
    const go = (x: object) => decidePdiCheck({ lotNumber: lot.lotNumber, reason: "Scratched", ...x }, db);
    await expect(go({ scrap: 51 })).rejects.toThrow(/Only 50 parts .* open a box/);
    await expect(go({ boxes: [{ boxCode: "BX-X", to: "SCRAP" }] })).rejects.toThrow(/isn't in stock/);
    await expect(go({ boxes: [{ boxCode: a.boxCode, to: "SCRAP" }], reason: "" })).rejects.toThrow(/what is wrong/);

    const r = await go({ regrind: 20, scrap: 60, boxes: [{ boxCode: a.boxCode, to: "REGRIND" }, { boxCode: b.boxCode, to: "SCRAP" }, { boxCode: c.boxCode, to: "OPEN" }] });
    expect(r).toMatchObject({ pass: 520, fail: 480, regrind: 220, scrap: 260 });
    expect([await at(lot.id, ids.fgBin), await ledger(lot.id)]).toEqual([520, 520]);
    const boxes = await db.fgBox.findMany({ where: { lotId: lot.id }, orderBy: { boxCode: "asc" } });
    expect(boxes.map((x) => x.status)).toEqual(["REJECTED", "REJECTED", "OPENED", "IN_STOCK", "IN_STOCK"]);
    expect(await stagingFor("REGRIND", db)).toMatchObject([{ qty: 2.2 }]); // one regrind lot: 220 x 10 g
    await expect(pack(171, 1)).rejects.toThrow(/Only 170 unboxed/); // 50 loose + 200 opened - 80 failed
  });
});

describe("IQC", () => {
  it("scraps a rejected lot at once, or leaves it for the store to send back", async () => {
    const a = await received("L-A"), b = await received("L-B"), c = await received("L-C");
    expect((await pendingCounts(db)).IQC).toBe(3);
    await expect(recordQc({ lotId: a.id, decision: "REJECTED", rejectAction: "SCRAP" }, db)).rejects.toThrow(/why/);
    await recordQc({ lotId: a.id, decision: "REJECTED", rejectAction: "SCRAP", remarks: "Contaminated" }, db);
    expect([await at(a.id, ids.stg), await ledger(a.id)]).toEqual([0, -100]);
    await recordQc({ lotId: b.id, decision: "REJECTED", rejectAction: "RETURN", remarks: "MFI out of spec" }, db);
    expect((await iqcQueue(db)).map((r) => [r.key, r.status])).toEqual([["L-C", "Waiting for QC"], ["L-B", "To send back"]]);
    expect((await pendingCounts(db)).IQC).toBe(1); // the return is the store's job now
    // the menu's numbers: QA has L-C to inspect, the store L-B to send back, and someone who does both sees each once
    const iqc = async (...permissions: string[]) => { const w = await workOfReceiving({ views: ["grn"], permissions }, db); return w.deliveries + w.checks + w.returns; };
    expect([await iqc("qc.inspect"), await iqc("rtv.manage"), await iqc("qc.inspect", "rtv.manage"), await iqc("pdi.release")]).toEqual([1, 1, 2, 0]);
    await returnToVendor({ lotNumber: "L-B", qty: 100, reason: "MFI out of spec" }, db);
    expect((await iqcQueue(db)).map((r) => r.key)).toEqual(["L-C"]);
    await recordQc({ lotId: c.id, decision: "REJECTED", remarks: "Wet" }, db); // an undecided reject, as older ones are
    await scrapRejectedLot({ lotNumber: "L-C" }, db);
    expect(await qcReports("IQC", {}, db)).toHaveLength(3);
    expect(await iqcQueue(db)).toEqual([]);
  });

  it("lets QA mark an older reject for return, once", async () => {
    const a = await received("L-A");
    await recordQc({ lotId: a.id, decision: "REJECTED", remarks: "Wet" }, db);
    expect(await iqcQueue(db)).toMatchObject([{ key: "L-A", status: "Return or scrap" }]);
    await returnRejectedLot({ lotNumber: "L-A" }, db);
    expect(await iqcQueue(db)).toMatchObject([{ key: "L-A", status: "To send back" }]);
    expect([(await pendingCounts(db)).IQC, await at(a.id, ids.stg)]).toEqual([0, 100]); // the store's job now, still in stock
    await expect(returnRejectedLot({ lotNumber: "L-A" }, db)).rejects.toThrow(/already marked/);
    await returnToVendor({ lotNumber: "L-A", qty: 100, reason: "Wet" }, db);
    expect(await iqcQueue(db)).toEqual([]);
    const b = await received("L-B");
    await expect(returnRejectedLot({ lotNumber: b.lotNumber }, db)).rejects.toThrow(/wasn't rejected/);
  });

  it("adds up what fails by stage, supplier, product and customer", async () => {
    const a = await received("L-A"); await received("L-B"); const c = await received("L-C");
    await recordQc({ lotId: a.id, decision: "REJECTED", rejectAction: "SCRAP", remarks: "Contaminated" }, db);
    await recordQc({ lotId: c.id, decision: "APPROVED" }, db);
    const { lot } = await book(ids.clip, 900, 100);
    const week = await db.demandLine.create({ data: { customerId: ids.customer, fgItemId: ids.clip, type: "FIRM", dueDate: new Date(), qty: 900 } });
    await db.lot.update({ where: { id: lot.id }, data: { demandLineId: week.id } });
    await decideFirstQc({ lotNumber: lot.lotNumber, regrind: 50, reason: "Flash" }, db);

    const [iqc, first, final] = await qualityKpis(30, db);
    expect(iqc).toMatchObject({ pending: 1, failed: 1, checked: 2, failPct: 50 });
    expect(first).toMatchObject({ pending: 1, failed: 150, checked: 1000, failPct: 15 }); // the press rejects still wait
    expect(final).toMatchObject({ pending: 0, failPct: null });
    const [s] = await supplierDefects(90, db);
    expect(s).toMatchObject({ supplier: "Polychem", lots: 3, rejected: 1, lastIssue: "Contaminated" });
    expect((await supplierIssues(ids.supplier, 90, db)).lots.map((l) => l.lotNumber)).toEqual(["L-A"]);
    expect(await productDefects(90, db)).toMatchObject([{ code: "FG-CLIP", made: 1000, press: 100, firstQc: 50, failed: 150, failPct: 15, regrindParts: 50 }]);
    expect(await customerDefects(90, db)).toMatchObject([{ customer: "Apex", regrindParts: 50, pendingParts: 100, regrindKg: 0.5 }]);
    // A lot with no order is still Apex's while only Apex orders the part; with a second buyer nobody can say.
    await db.lot.update({ where: { id: lot.id }, data: { demandLineId: null } });
    expect(await customerDefects(90, db)).toMatchObject([{ customer: "Apex", regrindParts: 50 }]);
    const other = await db.customer.create({ data: { code: "NOVA", name: "Nova", segment: "AUTOMOTIVE" } });
    await db.demandLine.create({ data: { customerId: other.id, fgItemId: ids.clip, type: "FIRM", dueDate: new Date(), qty: 5 } });
    expect(await customerDefects(90, db)).toMatchObject([{ customer: "No customer order", regrindParts: 50 }]);
  });
});

describe("Editing a QC", () => {
  type Stage = "IQC" | "FIRST_QC" | "FINAL_QC" | "PDI";
  const last = async (stage: Stage) => (await qcReports(stage, {}, db)).find((r) => !r.edited)!;
  const edit = async (stage: Stage) => { const r = await last(stage); return reopenQc({ stage, id: r.id, press: r.press, userId: "qa" }, db); };
  const inFg = async (lotId: string) => db.stockBalance.updateMany({ where: { lotId }, data: { locationId: ids.fgBin } });

  it("IQC: turns a scrapped lot into an accepted one, and an accepted one into a return", async () => {
    const lot = await received("L-A");
    await recordQc({ lotId: lot.id, decision: "REJECTED", rejectAction: "SCRAP", remarks: "By mistake", coaUrl: "COA-1" }, db);
    expect(await edit("IQC")).toBe("L-A");
    expect([await at(lot.id, ids.stg), await ledger(lot.id)]).toEqual([100, 0]); // -100 and +100
    expect(await iqcQueue(db)).toMatchObject([{ key: "L-A", status: "Waiting for QC", qty: 100 }]);
    await recordQc({ lotId: lot.id, decision: "APPROVED" }, db);
    expect((await last("IQC")).coaUrl).toBe("COA-1"); // the certificate is kept
    await edit("IQC");
    await recordQc({ lotId: lot.id, decision: "REJECTED", rejectAction: "RETURN", remarks: "Wet" }, db);
    const log = await qcReports("IQC", {}, db);
    expect(log.map((r) => [r.decision, !!r.edited])).toEqual([["REJECTED", false], ["APPROVED", true], ["REJECTED", true]]);
    await expect(reopenQc({ stage: "IQC", id: log[2].id, press: false }, db)).rejects.toThrow(/already edited/);
    await returnToVendor({ lotNumber: "L-A", qty: 100, reason: "Wet" }, db);
    expect(await whyNotReopen({ stage: "IQC", id: log[0].id, press: false }, db)).toMatch(/gone back to the supplier/);
  });

  it("First QC: failed parts and their regrind come back, unless the store has moved on", async () => {
    const { lot } = await book();
    await decideFirstQc({ lotNumber: lot.lotNumber, regrind: 30, scrap: 10, reason: "Flash" }, db);
    const first = await last("FIRST_QC");
    expect(await whyNotReopen({ stage: "FIRST_QC", id: first.id, press: false }, db)).toBeNull();
    expect((await last("FIRST_QC")).edited).toBeNull(); // asking changes nothing
    expect(await edit("FIRST_QC")).toBe(lot.lotNumber);
    expect([await at(lot.id, ids.stg), await ledger(lot.id)]).toEqual([1000, 1000]);
    expect(await stagingFor("REGRIND", db)).toEqual([]);
    expect((await productDefects(90, db))[0]).toMatchObject({ firstQc: 0, regrindParts: 0, scrapParts: 0 });

    await decideFirstQc({ lotNumber: lot.lotNumber, regrind: 20, reason: "Flash" }, db);
    const [rg] = await stagingFor("REGRIND", db);
    await countAndStore({ lotNumber: rg.lotNumber, toCode: "G1-01-01", countedQty: 0.2 }, db);
    await expect(edit("FIRST_QC")).rejects.toThrow(/already handled the regrind/);
    expect(await at(lot.id, ids.stg)).toBe(980); // nothing half done
    await countAndStore({ lotNumber: lot.lotNumber, toCode: "W1-01-01", countedQty: 980 }, db);
    await expect(edit("FIRST_QC")).rejects.toThrow(/already counted or moved/);
  });

  it("press rejects wait for a decision again", async () => {
    const { booking } = await book(ids.clip, 900, 100);
    await splitPressRejects({ bookingId: booking.id, regrind: 100, scrap: 0 }, db);
    expect(await edit("FIRST_QC")).toBe(`B:${booking.id}`);
    expect((await firstQcQueue(db)).find((r) => r.kind === "press")).toMatchObject({ qty: 100 });
    expect(await db.stockBalance.count({ where: { lot: { itemId: ids.rg }, qty: { gt: 0 } } })).toBe(0);
    expect(await splitPressRejects({ bookingId: booking.id, regrind: 0, scrap: 100 }, db)).toMatchObject({ left: 0 });
  });

  it("Final QC: the parts go back to assembly, whether or not the good ones took a lot of their own", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book();
    await badges();
    await sendForAssembly({ lotNumber: lot.lotNumber, fromCode: "W1-01-01", qty: 1000 }, db);
    await finishAssembly({ lotNumbers: [lot.lotNumber] }, db);
    const place = (await db.location.findFirstOrThrow({ where: { type: "ASSEMBLY" } })).id;
    for (const good of [590, 990]) { // part of the lot, then all of it
      const r = await checkAssembly({ lotNumber: lot.lotNumber, good, bad: 10, reason: "Cracked", badRegrind: 4, finalQc: true }, db);
      expect(r.lotNumber === lot.lotNumber).toBe(good === 990);
      expect(await edit("FINAL_QC")).toBe(lot.lotNumber);
      expect([await at(lot.id, place), await at(lot.id, ids.stg), await ledger(lot.id)]).toEqual([1000, 0, 1000]);
      expect(await finalQcQueue(db)).toMatchObject([{ lotNumber: lot.lotNumber, qty: 1000 }]); // all of it was assembled
      expect(await stagingFor("WIP", db)).toEqual([]);
      expect(await db.lot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ pdiStatus: "PENDING" });
    }
  });

  it("PDI: failed and opened boxes are boxes again, unless the opened parts were packed again", async () => {
    await setRule("requireFirstQc", false, db);
    const { lot } = await book();
    await inFg(lot.id);
    const pack = (qtyPerBox: number, boxCount: number) => packBoxes({ lotNumber: lot.lotNumber, binCode: "F1-01-01", customerId: ids.customer, qtyPerBox, boxCount }, db);
    const [a, b] = await packedThenStopped(lot.id, () => pack(400, 2));
    const go = () => decidePdiCheck({ lotNumber: lot.lotNumber, scrap: 5, reason: "Scratched", boxes: [{ boxCode: a.boxCode, to: "SCRAP" }, { boxCode: b.boxCode, to: "OPEN" }] }, db);
    await go();
    expect(await edit("PDI")).toBe(lot.lotNumber);
    expect([await at(lot.id, ids.fgBin), await ledger(lot.id), await db.fgBox.count({ where: { status: "IN_STOCK" } })]).toEqual([1000, 1000, 2]);
    expect(await pdiCheckQueue(db)).toMatchObject([{ key: lot.lotNumber, qty: 1000 }]);
    await go();
    await pack(500, 1);
    await expect(edit("PDI")).rejects.toThrow(/packed again/);
    expect((await db.fgBox.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("REJECTED");
  });
});

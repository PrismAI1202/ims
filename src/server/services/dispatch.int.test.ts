import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cancelDispatch, challanData, completeDispatch, createDispatch, dispatchProgress, recordReturnable, returnableBalances, scanBox, unscanBox, updateTransport } from "./dispatch";
import { boxLabel, linkLoadedBoxes, moveBox, packAndUse, packBoxes, packForOrders, packLots, takeStockBoxes, unboxedQty } from "./fg";
import { fgOverview, findBoxes, packPart } from "./fg-view";
import { transferStock } from "./inventory";
import { bookProduction, saveBom } from "./production";
import { decidePdi, pdiQueue } from "./pdi";
import { boxesToLoad, decidePdir, loadCheck, pdirReport, pdirWaiting, requestPdir } from "./pdir";
import { setRule } from "./settings";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;
let lotNumber: string;
let fgLotId: string;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  await setRule("requireFirstQc", false, db); // parts go straight to a bin: First QC has its own tests (quality.int.test.ts)
  for (const t of [
    "DemandLine", "ReturnableLedger", "FgBox", "DispatchLine", "Dispatch", "BookingConsumption", "ProductionBooking", "BomLine", "Bom",
    "IssueLine", "MaterialRequestLine", "MaterialRequest", "StockTransaction", "StockBalance", "QcInspection", "Lot",
    "Mould", "Machine", "Location", "Warehouse", "Customer", "Item",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);

  const mk = async (code: string, category: string, extra: Record<string, unknown> = {}) =>
    (await db.item.create({ data: { code, name: code, category: category as never, ...extra } })).id;
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const binA = await db.location.create({ data: { code: "A-01-01", rack: "A", shelf: "01", bin: "01", type: "STORAGE", warehouseId: wh.id } });
  const binB = await db.location.create({ data: { code: "A-01-02", rack: "A", shelf: "01", bin: "02", type: "STORAGE", warehouseId: wh.id } });
  const machine = await db.machine.create({ data: { code: "IMM-1", name: "90T" } });
  const mould = await db.mould.create({ data: { code: "MLD-1", name: "Clip", cavities: 4, runnerWeightG: 8 } });
  ids = {
    binA: binA.id, binB: binB.id, machine: machine.id, mould: mould.id,
    fg: await mk("FG-CLIP", "FG", { hsnCode: "39269099", unitPrice: 4.25, uom: "NOS" }),
    fg2: await mk("FG-OTHER", "FG", { uom: "NOS" }),
    pp: await mk("RM-PP", "RM_RESIN", { polymerGrade: "PP" }),
    crate: await mk("CRATE-A", "RETURNABLE", { uom: "NOS" }),
    apex: (await db.customer.create({ data: { code: "APEX", name: "Apex Motors", segment: "AUTOMOTIVE", labelFormat: "OEM", gstin: "27BBBBB1111B1Z6" } })).id,
    bright: (await db.customer.create({ data: { code: "BRIGHT", name: "Bright Home", segment: "NON_AUTOMOTIVE", labelFormat: "GENERIC" } })).id,
  };
  const bom = await saveBom({ fgItemId: ids.fg, mouldId: ids.mould, partWeightG: 10, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }] }, db);
  const r = await bookProduction({ bomId: bom.id, machineId: ids.machine, shift: "B", shots: 1000, goodParts: 3000, rejectParts: 100 }, db);
  fgLotId = r.fgLotId!;
  lotNumber = (await db.lot.findUniqueOrThrow({ where: { id: fgLotId } })).lotNumber;
  await db.lot.update({ where: { id: fgLotId }, data: { pdiStatus: "RELEASED" } }); // most tests are about loading, not final inspection
});

const pack = (over: Record<string, unknown> = {}) =>
  packBoxes({ lotNumber, binCode: "A-01-01", customerId: ids.apex, qtyPerBox: 500, boxCount: 2, ...over } as never, db);

async function openDispatch(qty = 1000, customerId = ids.apex) {
  return createDispatch({ customerId, vehicleNumber: "mh12ab1234", lines: [{ itemId: ids.fg, qty }] }, db);
}

describe("finished goods from production", () => {
  it("booking creates an approved FG lot with stock in a bin", async () => {
    const lot = await db.lot.findUniqueOrThrow({ where: { id: fgLotId }, include: { item: true } });
    expect(lot.item.code).toBe("FG-CLIP");
    expect(lot.qcStatus).toBe("APPROVED");
    const bal = await db.stockBalance.findFirstOrThrow({ where: { lotId: fgLotId } });
    expect(Number(bal.qty)).toBe(3000);
    expect((await db.productionBooking.findFirstOrThrow()).fgLotId).toBe(fgLotId);
  });
});

describe("packBoxes and labels", () => {
  it("makes numbered boxes for a customer that reserve stock", async () => {
    const boxes = await pack();
    expect(boxes).toHaveLength(2);
    expect(new Set(boxes.map((b) => b.boxCode)).size).toBe(2);
    expect(await unboxedQty(db, fgLotId, ids.binA)).toBe(2000);
    expect(Number((await db.stockBalance.findFirstOrThrow({ where: { lotId: fgLotId } })).qty)).toBe(3000); // stock unchanged
  });

  it("will not box more than is unboxed in that bin", async () => {
    await expect(pack({ qtyPerBox: 1000, boxCount: 4 })).rejects.toThrow(/Only 3000 unboxed/);
    await pack({ qtyPerBox: 1000, boxCount: 2 });
    await expect(pack({ qtyPerBox: 1000, boxCount: 2 })).rejects.toThrow(/Only 1000 unboxed/);
  });

  it("rejects bad quantities, non-FG lots and unknown bins", async () => {
    await expect(pack({ qtyPerBox: 0 })).rejects.toThrow(/above 0/);
    await expect(pack({ boxCount: 201 })).rejects.toThrow(/between 1 and 200/);
    await expect(pack({ binCode: "NOPE" })).rejects.toThrow(/Unknown bin/);
    await expect(pack({ lotNumber: "LOT-X" })).rejects.toThrow(/Unknown lot/);
    const rm = await db.lot.create({ data: { lotNumber: "L-RM", itemId: ids.pp, supplierLotNo: "S", receivedQty: 1, qcStatus: "APPROVED" } });
    await expect(pack({ lotNumber: rm.lotNumber })).rejects.toThrow(/not a finished-goods/);
  });

  it("uses the customer's label format and the production run's traceability data", async () => {
    const [oem] = await pack();
    const l = (await boxLabel(oem.boxCode, db))!;
    expect(l.title).toBe("OEM PART LABEL");
    expect(Object.fromEntries(l.fields)).toMatchObject({ "Part No": "FG-CLIP", Shift: "B", "Machine ID": "IMM-1", Quantity: "500" });
    expect(l.qrPayload.endsWith(oem.boxCode)).toBe(true);
    const [gen] = await pack({ customerId: ids.bright });
    expect((await boxLabel(gen.boxCode, db))!.qrPayload).toBe(gen.boxCode);
    expect(await boxLabel("BX-NOPE", db)).toBeNull();
  });

  it("stops a transfer from moving boxed parts out of their bin", async () => {
    await pack({ qtyPerBox: 1000, boxCount: 2 }); // 2000 boxed, 1000 free
    await expect(
      transferStock({ lotNumber, fromCode: "A-01-01", toCode: "A-01-02", qty: 1500 }, db),
    ).rejects.toThrow(/already in labelled boxes; only 1000/);
    await expect(transferStock({ lotNumber, fromCode: "A-01-01", toCode: "A-01-02", qty: 1000 }, db)).resolves.toBeTruthy();
  });
});

describe("packing takes cartons and bags out of stock", () => {
  it("uses a whole carton per box and a bag per part, oldest lot first, and says when stock runs out", async () => {
    const mk = async (code: string, lots: [string, number][]) => {
      const item = await db.item.create({ data: { code, name: code, category: "PACKAGING", uom: "NOS" } });
      for (const [i, [lotNumber, qty]] of lots.entries()) {
        const lot = await db.lot.create({ data: { lotNumber, itemId: item.id, supplierLotNo: lotNumber, receivedQty: qty, qcStatus: "APPROVED", receivedAt: new Date(2026, 0, i + 1) } });
        await db.stockBalance.create({ data: { lotId: lot.id, locationId: ids.binB, qty } });
      }
      return item.id;
    };
    const ctn = await mk("CTN", [["C-OLD", 2], ["C-NEW", 10]]), bag = await mk("BAG", [["B-1", 1000]]);
    await saveBom({ fgItemId: ids.fg, mouldId: ids.mould, partWeightG: 10, lines: [
      { itemId: ids.pp, kind: "RESIN", pct: 100 }, { itemId: ctn, kind: "PACKAGING", qtyPerPart: 0.002 }, { itemId: bag, kind: "PACKAGING", qtyPerPart: 1 },
    ] }, db);
    const { boxes, packing } = await packAndUse({ customerId: ids.apex, qtyPerBox: 500, lots: [{ lotNumber, binCode: "A-01-01", boxes: 2, partBox: 200 }] }, db);
    expect(boxes).toHaveLength(3);
    expect(packing.used).toEqual(expect.arrayContaining([{ code: "CTN", uom: "NOS", qty: 3 }, { code: "BAG", uom: "NOS", qty: 1000 }]));
    expect(packing.short).toEqual([{ code: "BAG", uom: "NOS", short: 200 }]);
    const left = await db.stockBalance.findMany({ where: { lot: { itemId: { in: [ctn, bag] } } }, include: { lot: true }, orderBy: { lot: { lotNumber: "asc" } } });
    expect(left.map((b) => [b.lot.lotNumber, Number(b.qty)])).toEqual([["B-1", 0], ["C-NEW", 9], ["C-OLD", 0]]);
    const moved = await db.stockTransaction.aggregate({ _sum: { qty: true }, where: { refType: "PACKING" } });
    expect(Number(moved._sum.qty)).toBe(-1003);
  });

  it("uses what was already issued to the job before touching the store", async () => {
    const item = await db.item.create({ data: { code: "CTN", name: "CTN", category: "PACKAGING", uom: "NOS" } });
    const lot = await db.lot.create({ data: { lotNumber: "C-1", itemId: item.id, supplierLotNo: "C-1", receivedQty: 10, qcStatus: "APPROVED" } });
    await db.stockBalance.create({ data: { lotId: lot.id, locationId: ids.binB, qty: 9 } });
    await saveBom({ fgItemId: ids.fg, mouldId: ids.mould, partWeightG: 10, lines: [{ itemId: ids.pp, kind: "RESIN", pct: 100 }, { itemId: item.id, kind: "PACKAGING", qtyPerPart: 0.002 }] }, db);
    await db.materialRequest.create({ data: { requestNumber: "MR-T", machineId: ids.machine, fgItemId: ids.fg, lines: { create: { itemId: item.id, qty: 1, issuedQty: 1, issues: { create: { lotId: lot.id, qty: 1 } } } } } });
    await pack(); // two boxes: one carton is at the machine, one comes from the store
    expect(Number((await db.stockBalance.findFirstOrThrow({ where: { lotId: lot.id } })).qty)).toBe(8);
    expect(Number((await db.productionLotUse.findFirstOrThrow({ where: { lotId: lot.id } })).qty)).toBe(1);
  });
});

describe("dispatch scanning", () => {
  it("accepts matching boxes, by bare code or full OEM record, and tracks progress", async () => {
    const [b1, b2] = await pack();
    const d = await openDispatch();
    await scanBox({ dispatchId: d.id, scan: b1.boxCode.toLowerCase() }, db);
    const oemScan = (await boxLabel(b2.boxCode, db))!.qrPayload;
    const r = await scanBox({ dispatchId: d.id, scan: oemScan }, db);
    expect(r).toMatchObject({ scannedForLine: 1000, ordered: 1000 });
    const p = await dispatchProgress(d.id, db);
    expect(p.complete).toBe(true);
    expect(p.boxes).toHaveLength(2);
  });

  it("refuses unknown, duplicate, wrong-customer and off-list boxes", async () => {
    const [mine] = await pack();
    const [theirs] = await pack({ customerId: ids.bright });
    const d = await openDispatch();
    await expect(scanBox({ dispatchId: d.id, scan: "BX-NOPE" }, db)).rejects.toThrow(/Unknown box/);
    await scanBox({ dispatchId: d.id, scan: mine.boxCode }, db);
    await expect(scanBox({ dispatchId: d.id, scan: mine.boxCode }, db)).rejects.toThrow(/already scanned/);
    await expect(scanBox({ dispatchId: d.id, scan: theirs.boxCode }, db)).rejects.toThrow(/different customer/);

    const lot2 = await db.lot.create({ data: { lotNumber: "L-2", itemId: ids.fg2, supplierLotNo: "S", receivedQty: 100, qcStatus: "APPROVED" } });
    await db.stockBalance.create({ data: { lotId: lot2.id, locationId: ids.binA, qty: 100 } });
    const [other] = await packBoxes({ lotNumber: "L-2", binCode: "A-01-01", customerId: ids.apex, qtyPerBox: 100, boxCount: 1 }, db);
    await expect(scanBox({ dispatchId: d.id, scan: other.boxCode }, db)).rejects.toThrow(/isn't on this pick list/);
  });

  it("will not let scans exceed the pick list and blocks a box on two dispatches", async () => {
    const [b1, b2, b3] = await pack({ boxCount: 3 });
    const d = await openDispatch(1000);
    await scanBox({ dispatchId: d.id, scan: b1.boxCode }, db);
    await scanBox({ dispatchId: d.id, scan: b2.boxCode }, db);
    await expect(scanBox({ dispatchId: d.id, scan: b3.boxCode }, db)).rejects.toThrow(/exceed the pick list/);
    const d2 = await openDispatch(500);
    await expect(scanBox({ dispatchId: d2.id, scan: b1.boxCode }, db)).rejects.toThrow(/another dispatch/);
  });

  it("lets a mistaken scan be undone", async () => {
    const [b1] = await pack();
    const d = await openDispatch(500);
    await scanBox({ dispatchId: d.id, scan: b1.boxCode }, db);
    await unscanBox({ dispatchId: d.id, boxCode: b1.boxCode }, db);
    expect((await dispatchProgress(d.id, db)).boxes).toHaveLength(0);
    await expect(unscanBox({ dispatchId: d.id, boxCode: b1.boxCode }, db)).rejects.toThrow(/isn't on this dispatch/);
  });
});

describe("completeDispatch", () => {
  it("fixes the selling price as the load leaves, so a later price change never alters the challan", async () => {
    const boxes = await pack();
    const d = await openDispatch();
    for (const b of boxes) await scanBox({ dispatchId: d.id, scan: b.boxCode }, db);
    expect((await challanData(d.id, db)).items[0].unitPrice).toBe(4.25); // still loading: today's price
    await completeDispatch({ dispatchId: d.id }, db);
    await db.item.update({ where: { id: ids.fg }, data: { unitPrice: 9 } });
    expect((await challanData(d.id, db)).items[0].unitPrice).toBe(4.25);
  });
  async function fullyLoaded() {
    const boxes = await pack();
    const d = await openDispatch(1000);
    for (const b of boxes) await scanBox({ dispatchId: d.id, scan: b.boxCode }, db);
    return { d, boxes };
  }

  it("moves stock out box by box, marks boxes dispatched and keeps the ledger balanced", async () => {
    const { d, boxes } = await fullyLoaded();
    const done = await completeDispatch({ dispatchId: d.id }, db);
    expect(done.status).toBe("DISPATCHED");
    expect(done.dispatchedAt).not.toBeNull();
    expect(Number((await db.stockBalance.findFirstOrThrow({ where: { lotId: fgLotId } })).qty)).toBe(2000);
    expect(await db.stockTransaction.count({ where: { type: "DISPATCH", lotId: fgLotId } })).toBe(boxes.length);
    expect((await db.fgBox.findMany({ where: { dispatchId: d.id } })).every((b) => b.status === "DISPATCHED")).toBe(true);
    const ledger = await db.stockTransaction.aggregate({ _sum: { qty: true }, where: { lotId: fgLotId } });
    const bals = await db.stockBalance.aggregate({ _sum: { qty: true }, where: { lotId: fgLotId } });
    expect(Number(ledger._sum.qty)).toBe(Number(bals._sum.qty));
  });

  it("closes the customer's open orders for that part, oldest due date first, and never touches forecast", async () => {
    const line = (qty: number, due: string, type: "FIRM" | "SPOT" | "FORECAST", customerId = ids.apex, fgItemId = ids.fg) =>
      db.demandLine.create({ data: { customerId, fgItemId, qty, dueDate: new Date(due), type } });
    const late = await line(600, "2026-10-01", "FIRM");
    const next = await line(700, "2026-11-20", "SPOT");
    const forecast = await line(5000, "2026-10-02", "FORECAST");
    const other = await line(900, "2026-10-01", "FIRM", ids.bright); // another customer's order for the same part
    const otherPart = await line(900, "2026-10-01", "FIRM", ids.apex, ids.fg2);

    const { d } = await fullyLoaded(); // ships 1000 parts
    await completeDispatch({ dispatchId: d.id }, db);

    const shipped = async (id: string) => (await db.demandLine.findUniqueOrThrow({ where: { id } })).shippedQty;
    expect(await shipped(late.id)).toBe(600);   // the overdue order is closed first
    expect(await shipped(next.id)).toBe(400);   // the rest goes to the next one
    expect(await shipped(forecast.id)).toBe(0); // a forecast is not an order
    expect(await shipped(other.id)).toBe(0);
    expect(await shipped(otherPart.id)).toBe(0);
  });

  it("refuses to dispatch a short or empty load and can't be completed twice", async () => {
    const boxes = await pack();
    const d = await openDispatch(1000);
    await expect(completeDispatch({ dispatchId: d.id }, db)).rejects.toThrow(/at least one box/);
    await scanBox({ dispatchId: d.id, scan: boxes[0].boxCode }, db);
    await expect(completeDispatch({ dispatchId: d.id }, db)).rejects.toThrow(/500 short/);
    await scanBox({ dispatchId: d.id, scan: boxes[1].boxCode }, db);
    await completeDispatch({ dispatchId: d.id }, db);
    await expect(completeDispatch({ dispatchId: d.id }, db)).rejects.toThrow(/already dispatched/);
    expect(Number((await db.stockBalance.findFirstOrThrow({ where: { lotId: fgLotId } })).qty)).toBe(2000); // not deducted twice
  });

  it("records crates going out and builds the customer balance", async () => {
    const { d } = await fullyLoaded();
    await completeDispatch({ dispatchId: d.id, crates: [{ itemId: ids.crate, qty: 20 }] }, db);
    const [row] = await returnableBalances(db);
    expect(row).toMatchObject({ customerName: "Apex Motors", itemCode: "CRATE-A", issued: 20, returned: 0, balance: 20 });
  });

  it("rejects crate lines that aren't returnable containers", async () => {
    const { d } = await fullyLoaded();
    await expect(completeDispatch({ dispatchId: d.id, crates: [{ itemId: ids.pp, qty: 5 }] }, db)).rejects.toThrow(/returnable/);
    expect((await db.dispatch.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("LOADING"); // rolled back
  });

  it("cancel releases the boxes for another dispatch", async () => {
    const { d, boxes } = await fullyLoaded();
    await cancelDispatch(d.id, db);
    const d2 = await openDispatch(1000);
    await expect(scanBox({ dispatchId: d2.id, scan: boxes[0].boxCode }, db)).resolves.toBeTruthy();
    await expect(scanBox({ dispatchId: d.id, scan: boxes[1].boxCode }, db)).rejects.toThrow(/cancelled/);
  });
});

describe("returnable ledger", () => {
  it("tracks returns against what is outstanding", async () => {
    await recordReturnable({ customerId: ids.apex, itemId: ids.crate, move: "ISSUED", qty: 100, note: "Opening balance" }, db);
    await recordReturnable({ customerId: ids.apex, itemId: ids.crate, move: "RETURNED", qty: 30 }, db);
    expect((await returnableBalances(db))[0]).toMatchObject({ issued: 100, returned: 30, balance: 70 });
    await expect(
      recordReturnable({ customerId: ids.apex, itemId: ids.crate, move: "RETURNED", qty: 71 }, db),
    ).rejects.toThrow(/only has 70.*outstanding/);
  });

  it("keeps customers separate and validates the item and quantity", async () => {
    await recordReturnable({ customerId: ids.apex, itemId: ids.crate, move: "ISSUED", qty: 10 }, db);
    await expect(
      recordReturnable({ customerId: ids.bright, itemId: ids.crate, move: "RETURNED", qty: 1 }, db),
    ).rejects.toThrow(/only has 0/);
    await expect(recordReturnable({ customerId: ids.apex, itemId: ids.pp, move: "ISSUED", qty: 1 }, db)).rejects.toThrow(/returnable/);
    await expect(recordReturnable({ customerId: ids.apex, itemId: ids.crate, move: "ISSUED", qty: 1.5 }, db)).rejects.toThrow(/whole number/);
  });
});

describe("createDispatch validation", () => {
  it("needs lines, FG parts and no duplicate parts, but not a vehicle", async () => {
    const base = { customerId: ids.apex, vehicleNumber: "MH12", lines: [{ itemId: ids.fg, qty: 10 }] };
    const noVehicle = await createDispatch({ customerId: ids.apex, lines: [{ itemId: ids.fg, qty: 10 }] }, db);
    expect(noVehicle.vehicleNumber).toBeNull();
    expect((await createDispatch({ ...base, vehicleNumber: " " }, db)).vehicleNumber).toBeNull();
    await expect(createDispatch({ ...base, lines: [] }, db)).rejects.toThrow(/at least one/);
    await expect(createDispatch({ ...base, lines: [{ itemId: ids.pp, qty: 1 }] }, db)).rejects.toThrow(/finished-goods/);
    await expect(createDispatch({ ...base, lines: [{ itemId: ids.fg, qty: 1 }, { itemId: ids.fg, qty: 2 }] }, db)).rejects.toThrow(/once/);
    const d = await createDispatch({ ...base, vehicleNumber: "mh12 ab" }, db);
    expect(d.vehicleNumber).toBe("MH12 AB");
    expect(d.dcNumber).toMatch(/^DC-/);
  });
});

describe("final inspection (PDI)", () => {
  it("books FG lots as pending, and the rule can be switched off", async () => {
    const bom = await db.bom.findFirstOrThrow();
    const book = async () => (await db.lot.findUniqueOrThrow({ where: { id: (await bookProduction({ bomId: bom.id, machineId: ids.machine, shift: "A", shots: 10, goodParts: 40, rejectParts: 0 }, db)).fgLotId! } })).pdiStatus;
    expect(await book()).toBe("PENDING");
    await setRule("requirePdi", false, db);
    try { expect(await book()).toBe("NOT_REQUIRED"); } finally { await setRule("requirePdi", true, db); }
  });

  it("blocks loading until QA releases the lot, and blocks holding once boxes are on a truck", async () => {
    const [b1, b2] = await pack();
    await db.lot.update({ where: { id: fgLotId }, data: { pdiStatus: "PENDING" } }); // packed before QA had to come first
    const d = await openDispatch(1000);
    expect((await pdiQueue(db))[0]).toMatchObject({ lotNumber, status: "PENDING", boxes: 2 });
    await expect(scanBox({ dispatchId: d.id, scan: b1.boxCode }, db)).rejects.toThrow(/waiting for final inspection/);

    await expect(decidePdi({ lotNumber, release: false }, db)).rejects.toThrow(/why/);
    await decidePdi({ lotNumber, release: false, remarks: "Flash on cavity 3" }, db);
    await expect(scanBox({ dispatchId: d.id, scan: b1.boxCode }, db)).rejects.toThrow(/on hold/);

    await decidePdi({ lotNumber, release: true, userId: "qa" }, db);
    expect(await db.lot.findUniqueOrThrow({ where: { id: fgLotId } })).toMatchObject({ pdiStatus: "RELEASED", pdiById: "qa" });
    await scanBox({ dispatchId: d.id, scan: b1.boxCode }, db);
    await scanBox({ dispatchId: d.id, scan: b2.boxCode }, db);
    await expect(decidePdi({ lotNumber, release: false, remarks: "late find" }, db)).rejects.toThrow(/being loaded/);
    expect(await pdiQueue(db)).toEqual([]);
  });

  it("only applies to FG lots that need it", async () => {
    await db.lot.update({ where: { id: fgLotId }, data: { pdiStatus: "NOT_REQUIRED" } });
    await expect(decidePdi({ lotNumber, release: true }, db)).rejects.toThrow(/doesn't need/);
    await expect(decidePdi({ lotNumber: "NOPE", release: true }, db)).rejects.toThrow(/Unknown lot/);
  });
});

describe("transport details", () => {
  it("are added later, normalised, cleared by blanking, and refused for a cancelled dispatch", async () => {
    const d = await createDispatch({ customerId: ids.apex, lines: [{ itemId: ids.fg, qty: 10 }] }, db);
    expect(d.vehicleNumber).toBeNull();
    expect(await updateTransport(d.id, { vehicleNumber: " mh12 ab1234 ", driverName: " Ravi " }, db)).toMatchObject({ vehicleNumber: "MH12 AB1234", driverName: "Ravi" });
    await expect(updateTransport(d.id, { vehicleNumber: "!!" }, db)).rejects.toThrow(/letters and digits/);
    expect(await updateTransport(d.id, { vehicleNumber: "", driverName: "" }, db)).toMatchObject({ vehicleNumber: null, driverName: null });
    await cancelDispatch(d.id, db);
    await expect(updateTransport(d.id, { vehicleNumber: "MH12" }, db)).rejects.toThrow(/cancelled/);
    await expect(updateTransport("nope", {}, db)).rejects.toThrow(/Unknown dispatch/);
  });
});

describe("boxes belong to a customer PO", () => {
  const line = (over: Record<string, unknown> = {}) => db.demandLine.create({ data: { customerId: ids.apex, fgItemId: ids.fg, type: "FIRM", qty: 1000, dueDate: new Date("2026-12-28"), customerRef: "PO-B", ...over } as never });
  const of = async (code: string) => (await db.fgBox.findUniqueOrThrow({ where: { boxCode: code } })).demandLineId;
  const send = async (codes: string[], qty: number) => {
    const d = await openDispatch(qty);
    for (const c of codes) await scanBox({ dispatchId: d.id, scan: c }, db);
    await completeDispatch({ dispatchId: d.id }, db);
  };

  it("packs several lots' worth for a PO, taking its customer, with one part-filled box", async () => {
    const a = await line();
    const boxes = await packLots({ demandLineId: a.id, qtyPerBox: 400, lots: [{ lotNumber, binCode: "A-01-01", boxes: 2, partBox: 200 }] }, db);
    expect(boxes.map((b) => [b.qty, b.customerId, b.demandLineId])).toEqual([[400, ids.apex, a.id], [400, ids.apex, a.id], [200, ids.apex, a.id]]);
  });

  it("refuses an order for another part or one already sent, and packs for stock without one", async () => {
    const other = await line({ fgItemId: ids.fg2 }), done = await line({ shippedQty: 1000 });
    await expect(pack({ demandLineId: other.id })).rejects.toThrow(/different part/);
    await expect(pack({ demandLineId: done.id })).rejects.toThrow(/sent in full/);
    const [b] = await packBoxes({ lotNumber, binCode: "A-01-01", qtyPerBox: 500, boxCount: 1 }, db);
    expect([b.customerId, b.demandLineId]).toEqual([ids.apex, null]);
  });

  it("moves a box to another PO of the same customer or back to stock, and gives stock boxes to a PO", async () => {
    const a = await line(), b = await line({ customerRef: "PO-A" }), theirs = await line({ customerId: ids.bright });
    const [box, spare] = await pack({ demandLineId: a.id });
    await moveBox({ boxCode: box.boxCode, demandLineId: b.id }, db);
    expect(await of(box.boxCode)).toBe(b.id);
    await expect(moveBox({ boxCode: box.boxCode, demandLineId: theirs.id }, db)).rejects.toThrow(/different customer/);
    await moveBox({ boxCode: spare.boxCode, demandLineId: null }, db);
    await expect(takeStockBoxes({ demandLineId: b.id, fgItemId: ids.fg, count: 2 }, db)).rejects.toThrow(/Only 1 box is left/);
    expect(await of(spare.boxCode)).toBeNull();
    expect(await takeStockBoxes({ demandLineId: b.id, fgItemId: ids.fg, count: 1 }, db)).toBe(1);
    expect(await of(spare.boxCode)).toBe(b.id);
  });

  it("sends a box against its own PO, not the one due first, and a stock box against the oldest order", async () => {
    const early = await line({ customerRef: "PO-A", dueDate: new Date("2026-12-21") }), late = await line();
    const mine = await pack({ demandLineId: late.id, boxCount: 1 }), stock = await pack({ boxCount: 1 });
    await send([stock[0].boxCode, mine[0].boxCode], 1000);
    expect((await db.demandLine.findMany({ orderBy: { dueDate: "asc" } })).map((l) => l.shippedQty)).toEqual([500, 500]);
    expect([await of(stock[0].boxCode), await of(mine[0].boxCode)]).toEqual([early.id, late.id]);
    await expect(moveBox({ boxCode: mine[0].boxCode, demandLineId: early.id }, db)).rejects.toThrow(/already been dispatched/);
  });

  it("links loaded boxes to the order due first and leaves the rest for stock", async () => {
    const late = await line({ qty: 500 }), early = await line({ qty: 500, dueDate: new Date("2026-12-21"), customerRef: "PO-A" });
    const boxes = await pack({ boxCount: 3 });
    await linkLoadedBoxes(db);
    expect((await Promise.all(boxes.map((b) => of(b.boxCode)))).sort()).toEqual([early.id, late.id, null].sort());
  });

  it("packs before PDI, and the boxes wait for PDI before they count as ready; a held lot can't be packed", async () => {
    await line({ customerRef: "PO-A", dueDate: new Date("2026-12-21") }); await line();
    await db.lot.update({ where: { id: fgLotId }, data: { pdiStatus: "PENDING" } });
    let v = await fgOverview(db);
    expect(v.orders.map((o) => [o.po, o.loose, o.checking, o.state])).toEqual([["PO-A", 1000, 0, "pack"], ["PO-B", 1000, 0, "pack"]]);
    expect(v.waiting).toMatchObject([{ lot: lotNumber, boxes: 0, loose: 3000, qty: 3000, due: "2026-12-21", pos: ["PO-A", "PO-B"], customer: "Apex Motors" }]);
    expect(await packPart(ids.fg, db)).toMatchObject({ lots: [{ lot: lotNumber, free: 3000 }], withQa: 0 });
    await decidePdi({ lotNumber, release: false, remarks: "Flash" }, db);
    await expect(pack()).rejects.toThrow(/on hold, so it can't be packed/);
    await db.lot.update({ where: { id: fgLotId }, data: { pdiStatus: "PENDING" } });
    const a = (await db.demandLine.findFirstOrThrow({ where: { customerRef: "PO-A" } })).id;
    expect(await pack({ demandLineId: a, boxCount: 2 })).toHaveLength(2);
    v = await fgOverview(db);
    expect(v.orders.map((o) => [o.po, o.ready, o.waiting, o.state])).toEqual([["PO-A", 0, 1000, "qa"], ["PO-B", 0, 0, "pack"]]);
    await decidePdi({ lotNumber, release: true }, db);
    v = await fgOverview(db);
    expect(v.orders.map((o) => [o.po, o.ready, o.state])).toEqual([["PO-A", 1000, "ready"], ["PO-B", 0, "pack"]]);
  });

  it("shows the orders, QA lots and stock, and finds a box by its PO", async () => {
    const a = await line();
    const [b] = await pack({ demandLineId: a.id, boxCount: 1 });
    await pack({ boxCount: 1 });
    let v = await fgOverview(db);
    expect(v.orders.map((o) => [o.po, o.ready, o.stock, o.toCome, o.state])).toEqual([["PO-B", 500, 500, 0, "pack"]]);
    expect(v.stock.map((s) => [s.boxes, s.qty, s.loose])).toEqual([[1, 500, 2000]]);
    await db.lot.update({ where: { id: fgLotId }, data: { pdiStatus: "HOLD", pdiNote: "Scratches" } });
    v = await fgOverview(db);
    expect(v.held.map((l) => [l.boxes, l.note, [...l.pos].sort()])).toEqual([[2, "Scratches", ["For stock", "PO-B"]]]);
    expect(v.orders[0]).toMatchObject({ ready: 0, held: 500, toCome: 1000, state: "come" });
    expect((await packPart(ids.fg, db))?.lots).toEqual([]);
    const found = await findBoxes({ q: "po-b", filter: "stock", page: 1 }, db);
    expect([found.total, found.rows[0].boxCode]).toEqual([1, b.boxCode]);
    expect((await findBoxes({ filter: "nopo", page: 1 }, db)).total).toBe(1);
  });
});

describe("QA checks a load before it goes on the truck (PDIR)", () => {
  const OK = { answers: { size: true, look: true, fit: true, pack: true, label: true }, sizes: "42.1 mm" }, BAD = { ...OK, answers: { ...OK.answers, look: false } };
  let second: { id: string; lotNumber: string };
  beforeEach(async () => {
    await db.customer.update({ where: { id: ids.apex }, data: { pdirRequired: true } });
    second = await db.lot.create({ data: { lotNumber: "L-NEW", itemId: ids.fg, supplierLotNo: "PB-NEW", receivedQty: 1000, qcStatus: "APPROVED", pdiStatus: "RELEASED", receivedAt: new Date("2030-01-01") } });
    await db.stockBalance.create({ data: { lotId: second.id, locationId: ids.binA, qty: 1000 } });
  });
  const rows = async (dispatchId: string) => (await loadCheck(dispatchId, db)).lots;
  const decide = async (dispatchId: string, lot: string, checks: typeof OK = OK, over: Record<string, unknown> = {}) =>
    decidePdir({ id: (await rows(dispatchId)).find((r) => r.lotNumber === lot)!.id, sampleQty: 20, checks, remarks: checks === BAD ? "Scratches" : undefined, userId: "qa", ...over }, db);

  it("sends the oldest lots, and loads only what QA has passed", async () => {
    const [a, b] = await pack(), [c] = await pack({ lotNumber: "L-NEW", boxCount: 1 });
    const d = await openDispatch(1000);
    await expect(scanBox({ dispatchId: d.id, scan: a.boxCode }, db)).rejects.toThrow(/Send the lot to QA first/);
    expect(await requestPdir({ dispatchId: d.id }, db)).toMatchObject({ lots: [{ lotNumber, qty: 1000 }], short: [] });
    await expect(requestPdir({ dispatchId: d.id }, db)).rejects.toThrow(/already with QA or passed/);
    await expect(scanBox({ dispatchId: d.id, scan: a.boxCode }, db)).rejects.toThrow(/still checking/);
    expect(await pdirWaiting(db)).toBe(1);
    expect(await decide(d.id, lotNumber)).toMatchObject({ result: "PASSED", waiting: 0 });
    await scanBox({ dispatchId: d.id, scan: a.boxCode }, db);
    await expect(scanBox({ dispatchId: d.id, scan: c.boxCode }, db)).rejects.toThrow(/hasn't checked lot L-NEW/);
    await scanBox({ dispatchId: d.id, scan: b.boxCode }, db);
    expect((await completeDispatch({ dispatchId: d.id }, db)).status).toBe("DISPATCHED");
    expect(await pdirReport(d.id, db)).toMatchObject({ lots: [{ status: "PASSED", sampleQty: 20 }] });
  });

  it("puts a failed lot on hold, takes another one, and keeps both decisions", async () => {
    await pack(); await pack({ lotNumber: "L-NEW" });
    const d = await openDispatch(1000);
    await requestPdir({ dispatchId: d.id }, db);
    await expect(decide(d.id, lotNumber, BAD, { remarks: " " })).rejects.toThrow(/what is wrong/);
    await decide(d.id, lotNumber, BAD);
    expect(await db.lot.findUniqueOrThrow({ where: { id: fgLotId } })).toMatchObject({ pdiStatus: "HOLD", pdiNote: expect.stringContaining("Scratches") });
    expect((await loadCheck(d.id, db)).toSend).toEqual([{ code: "FG-CLIP", qty: 1000 }]);
    expect(await requestPdir({ dispatchId: d.id }, db)).toMatchObject({ lots: [{ lotNumber: "L-NEW", qty: 1000 }] });
    await decide(d.id, "L-NEW");
    // Sorted and released again: it needs a new check, and the old one stays on record.
    await decidePdi({ lotNumber, release: true }, db);
    const box = await db.fgBox.findFirstOrThrow({ where: { lotId: fgLotId } });
    await expect(scanBox({ dispatchId: d.id, scan: box.boxCode }, db)).rejects.toThrow(/failed QA's check/);
    await requestPdir({ dispatchId: d.id, scan: box.boxCode }, db);
    expect((await rows(d.id)).map((r) => r.status).sort()).toEqual(["PASSED", "PENDING"]);
    expect((await pdirReport(d.id, db))!.lots).toHaveLength(3);
  });

  it("stops a truck whose boxes are from a lot that failed on another load", async () => {
    const [a] = await pack({ boxCount: 4 });
    const one = await openDispatch(500), two = await openDispatch(500);
    await requestPdir({ dispatchId: one.id }, db);
    await decide(one.id, lotNumber);
    await scanBox({ dispatchId: one.id, scan: a.boxCode }, db);
    await requestPdir({ dispatchId: two.id }, db);
    await decide(two.id, lotNumber, BAD);
    await expect(completeDispatch({ dispatchId: one.id }, db)).rejects.toThrow(/on hold by QA. Take its boxes off/);
  });

  it("checks the answers, lets only one person decide, and says when boxes are short", async () => {
    await pack({ boxCount: 1 });
    const d = await openDispatch(1000);
    expect((await requestPdir({ dispatchId: d.id }, db)).short).toEqual([{ code: "FG-CLIP", qty: 500 }]);
    await expect(requestPdir({ dispatchId: d.id }, db)).rejects.toThrow(/No more packed boxes are ready for FG-CLIP/);
    const { id } = (await rows(d.id))[0];
    await expect(decidePdir({ id, sampleQty: 501, checks: OK }, db)).rejects.toThrow(/between 1 and 500/);
    await expect(decidePdir({ id, sampleQty: 5, checks: { answers: { size: true }, sizes: "1" } }, db)).rejects.toThrow(/every check/);
    await expect(decidePdir({ id, sampleQty: 5, checks: { ...OK, sizes: "" } }, db)).rejects.toThrow(/sizes you measured/);
    const both = await Promise.allSettled([decidePdir({ id, sampleQty: 5, checks: OK }, db), decidePdir({ id, sampleQty: 5, checks: OK }, db)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("is only needed for customers that ask for it, or when dispatch asks", async () => {
    const [a] = await pack({ customerId: ids.bright });
    const d = await openDispatch(1000, ids.bright);
    await scanBox({ dispatchId: d.id, scan: a.boxCode }, db);
    await requestPdir({ dispatchId: d.id }, db);
    await expect(completeDispatch({ dispatchId: d.id }, db)).rejects.toThrow(/1000 scanned|500 of 1000/);
    expect((await db.dispatch.findUniqueOrThrow({ where: { id: d.id } })).pdirRequired).toBe(true);
    await cancelDispatch(d.id, db);
    expect(await pdirWaiting(db)).toBe(0); // a cancelled load leaves QA's list
  });
});

describe("packing several deliveries together", () => {
  const line = (over: Record<string, unknown> = {}) => db.demandLine.create({ data: { customerId: ids.apex, fgItemId: ids.fg, type: "FIRM", dueDate: new Date("2027-01-10"), qty: 700, customerRef: "PO-A", ...over } as never });

  it("makes each delivery its own boxes, all or nothing, for each PO's own customer", async () => {
    const a = await line(), b = await line({ customerId: ids.bright, customerRef: "PO-B", qty: 500 });
    const lots = (boxes: number, partBox = 0) => [{ lotNumber, binCode: "A-01-01", boxes, partBox }];
    const { boxes } = await packForOrders({ qtyPerBox: 500, packs: [{ demandLineId: a.id, lots: lots(1, 200) }, { demandLineId: b.id, lots: lots(1) }, { demandLineId: null, lots: lots(1) }] }, db);
    expect(boxes.map((x) => [x.demandLineId, x.customerId, x.qty])).toEqual([[a.id, ids.apex, 500], [a.id, ids.apex, 200], [b.id, ids.bright, 500], [null, expect.any(String), 500]]);
    expect(await unboxedQty(db, fgLotId, ids.binA)).toBe(1300);
    // Together they ask for more than is loose, so nothing is packed.
    await expect(packForOrders({ qtyPerBox: 500, packs: [{ demandLineId: a.id, lots: lots(2) }, { demandLineId: b.id, lots: lots(1) }] }, db)).rejects.toThrow(/Only 300 unboxed/);
    expect(await db.fgBox.count()).toBe(4);
  });

  it("offers the box the BOM's carton holds until the part has been boxed", async () => {
    const carton = await db.item.create({ data: { code: "CTN", name: "Carton", category: "PACKAGING", uom: "NOS" } }), bag = await db.item.create({ data: { code: "PB", name: "Bag", category: "PACKAGING", uom: "NOS" } });
    const bom = await db.bom.findUniqueOrThrow({ where: { fgItemId: ids.fg } });
    await db.bomLine.createMany({ data: [{ bomId: bom.id, itemId: bag.id, kind: "PACKAGING", qtyPerPart: 1, stage: "PACKING" }, { bomId: bom.id, itemId: carton.id, kind: "PACKAGING", qtyPerPart: 0.002, stage: "PACKING" }] });
    expect(await packPart(ids.fg, db)).toMatchObject({ boxSize: 500, sizeFromBom: true });
    await pack({ qtyPerBox: 250, boxCount: 1 });
    expect(await packPart(ids.fg, db)).toMatchObject({ boxSize: 250, sizeFromBom: false });
  });
});

describe("boxes to fetch, and the customer's PO on the challan", () => {
  it("names the bins and boxes that make up what is still to load", async () => {
    const [x] = await pack({ qtyPerBox: 200, boxCount: 1 }), two = await pack({ qtyPerBox: 500, boxCount: 2 });
    const d = await openDispatch(1000);
    expect(await boxesToLoad(d.id, db)).toEqual({ rows: [{ code: "FG-CLIP", bin: "A-01-01", lotNumber, boxes: two.map((b) => b.boxCode), qty: 1000 }], short: [] });
    await scanBox({ dispatchId: d.id, scan: two[0].boxCode }, db);
    expect((await boxesToLoad(d.id, db)).rows[0]).toMatchObject({ boxes: [two[1].boxCode], qty: 500 });
    const big = await openDispatch(5000);
    expect((await boxesToLoad(big.id, db)).short).toEqual([{ code: "FG-CLIP", qty: 4300 }]); // 200 + 500 are free
    expect(x.qty).toBe(200);
  });

  it("offers only boxes QA has passed when the load needs its check", async () => {
    await db.customer.update({ where: { id: ids.apex }, data: { pdirRequired: true } });
    await pack();
    const d = await openDispatch(1000);
    expect(await boxesToLoad(d.id, db)).toEqual({ rows: [], short: [{ code: "FG-CLIP", qty: 1000 }] });
    await requestPdir({ dispatchId: d.id }, db);
    await db.pdirLot.updateMany({ data: { status: "PASSED" } });
    expect((await boxesToLoad(d.id, db)).rows).toMatchObject([{ qty: 1000 }]);
  });

  it("prints each box's customer PO number, and none for a box without one", async () => {
    const l = await db.demandLine.create({ data: { customerId: ids.apex, fgItemId: ids.fg, type: "FIRM", dueDate: new Date("2027-01-10"), qty: 500, customerRef: "CPO-77" } });
    const boxes = [...await pack({ boxCount: 1, demandLineId: l.id }), ...await pack({ boxCount: 1 })];
    const d = await openDispatch(1000);
    for (const b of boxes) await scanBox({ dispatchId: d.id, scan: b.boxCode }, db);
    const c = await challanData(d.id, db);
    expect(c.pos).toEqual(["CPO-77"]);
    expect(c.dispatch.boxes.map((b) => c.poOf(b))).toEqual(["CPO-77", null]);
  });
});

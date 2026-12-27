import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { shelfState } from "@/lib/store-shelf";
import { shelfItemDetail, storeShelves } from "./store-shelf";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;
beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of [
    "PoAmendment", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "StockCountLine", "StockCount", "IssueLine",
    "MaterialRequestLine", "MaterialRequest", "ProductionLotUse", "StockTransaction", "StockBalance", "FgBox", "Lot", "PlanSlot", "DemandLine", "Customer", "Supplier",
    "Location", "Warehouse", "Item", "AppSetting",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const loc = async (code: string, type: "STORAGE" | "STAGING", store?: "RM" | "WIP" | "FG") => (await db.location.create({ data: { code, rack: code.split("-")[0], shelf: "01", bin: "01", type, store, warehouseId: wh.id } })).id;
  const resin = await db.item.create({ data: { code: "RM-PP", name: "PP resin", category: "RM_RESIN", uom: "KG", minStock: 100, reorderPoint: 200, maxStock: 1000 } });
  const part = await db.item.create({ data: { code: "FG-1", name: "Cap", category: "FG", uom: "PCS" } });
  const sup = await db.supplier.create({ data: { code: "SUP", name: "Polymers Ltd", leadTimeDays: 7 } });
  const cust = await db.customer.create({ data: { code: "CUS", name: "Acme", segment: "NON_AUTOMOTIVE" } });
  ids = { stg: await loc("STG-01", "STAGING"), rm: await loc("R1-01-01", "STORAGE", "RM"), wip: await loc("W1-01-01", "STORAGE", "WIP"), fg: await loc("F1-01-01", "STORAGE", "FG"), resin: resin.id, part: part.id, sup: sup.id, cust: cust.id };
});
const lotIn = async (lotNumber: string, itemId: string, locationId: string, qty: number, extra: object = {}) => {
  const lot = await db.lot.create({ data: { lotNumber, itemId, supplierLotNo: "H1", receivedQty: qty, qcStatus: "APPROVED", ...extra } });
  await db.stockBalance.create({ data: { lotId: lot.id, locationId, qty } });
  await db.stockTransaction.create({ data: { type: "GRN_IN", lotId: lot.id, locationId, qty } });
};

describe("what each store holds", () => {
  it("counts a bought item's usable stock, what is still in staging or with QA, and only approved orders on their way", async () => {
    await lotIn("LOT-A", ids.resin, ids.rm, 40, { receivedAt: new Date("2026-01-02") });
    await lotIn("LOT-B", ids.resin, ids.stg, 10);
    await lotIn("LOT-C", ids.resin, ids.stg, 500, { qcStatus: "PENDING_QC" });
    const po = (poNumber: string, status: "APPROVED" | "PENDING_APPROVAL", expectedDate: string) => db.purchaseOrder.create({ data: { poNumber, supplierId: ids.sup, segment: "NON_AUTOMOTIVE", status, lines: { create: [{ itemId: ids.resin, qty: 300, receivedQty: 100, price: 90, expectedDate: new Date(expectedDate) }] } } });
    await po("PO-LATE", "APPROVED", "2027-02-01"); await po("PO-SOON", "APPROVED", "2027-01-05"); await po("PO-WAIT", "PENDING_APPROVAL", "2027-01-01");
    const { RM } = await storeShelves(db);
    expect(RM).toMatchObject({ staging: 2, toStore: 1 });
    expect(RM.items).toHaveLength(1);
    const i = RM.items[0];
    expect(i).toMatchObject({ have: 50, staged: 10, atQc: 500, order: 400, level: "RED", bins: ["R1-01-01"], lots: ["LOT-A", "LOT-B", "LOT-C"] });
    expect(i.deliveries.map((d) => [d.poNumber, d.qty, d.due])).toEqual([["PO-SOON", 200, "2027-01-05"], ["PO-LATE", 200, "2027-02-01"]]);
    expect(shelfState("RM", i).label).toBe("Low, on the way");
  });

  it("judges a part in WIP and FG against the same firm orders, estimates and later weeks left out", async () => {
    await lotIn("LOT-F", ids.part, ids.fg, 40); await lotIn("LOT-W", ids.part, ids.wip, 30, { pdiStatus: "PENDING" });
    const now = Date.now(), line = (qty: number, days: number, type: "FIRM" | "FORECAST", shippedQty = 0) => db.demandLine.create({ data: { customerId: ids.cust, fgItemId: ids.part, dueDate: new Date(now + days * 86_400_000), qty, shippedQty, type, customerRef: "CPO-7" } });
    await line(80, 3, "FIRM", 20); await line(40, 10, "FIRM"); await line(500, 5, "FORECAST"); await line(500, 60, "FIRM");
    const s = await storeShelves(db), fg = s.FG.items[0], wip = s.WIP.items[0];
    expect(fg).toMatchObject({ have: 40, other: 30, need: 100 });
    expect(wip).toMatchObject({ have: 30, other: 40, need: 100, pdi: 30 });
    expect(fg.why).toHaveLength(1);
    expect(fg.why[0]).toMatchObject({ po: "CPO-7", customer: "Acme", qty: 100 });
    expect([shelfState("FG", fg).label, shelfState("WIP", wip).label]).toEqual(["Short 30", "Short 30"]);
  });

  it("opens an item with the lots and movements of that store only, oldest lot first", async () => {
    await lotIn("LOT-NEW", ids.part, ids.fg, 5, { receivedAt: new Date("2026-02-01") });
    await lotIn("LOT-OLD", ids.part, ids.fg, 7, { receivedAt: new Date("2026-01-01") });
    await lotIn("LOT-WIP", ids.part, ids.wip, 9);
    const d = await shelfItemDetail("FG", ids.part, db);
    expect(d.lots.map((l) => [l.lotNumber, l.qty, l.received])).toEqual([["LOT-OLD", 7, "2026-01-01"], ["LOT-NEW", 5, "2026-02-01"]]);
    expect(d.moves.map((m) => m.lot).sort()).toEqual(["LOT-NEW", "LOT-OLD"]);
  });
});

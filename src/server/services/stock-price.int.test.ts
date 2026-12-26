import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createGrn, createPurchaseOrder, createPurchaseOrderIn } from "./inventory";
import { amendPurchaseOrder, updatePurchaseOrder } from "./purchase";
import { itemPurchases, stockPrices } from "./stock-price";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

const by = { id: "u1", name: "Asha" };
const d = (s: string) => new Date(`${s}T08:00:00Z`);
let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of [
    "QcInspection", "StockTransaction", "StockBalance", "Lot", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceChange", "PriceMaster", "Supplier", "Location", "Warehouse", "Item",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const loc = await db.location.create({ data: { code: "STG", rack: "S", shelf: "1", bin: "1", type: "STAGING", warehouseId: wh.id } });
  const item = await db.item.create({ data: { code: "RM", name: "Resin", category: "RM_RESIN", uom: "KG" } });
  const a = await db.supplier.create({ data: { code: "A", name: "A Co", leadTimeDays: 5 } }), b = await db.supplier.create({ data: { code: "B", name: "B Co", leadTimeDays: 5 } });
  await db.priceMaster.create({ data: { itemId: item.id, supplierId: a.id, price: 100 } });
  ids = { loc: loc.id, item: item.id, a: a.id, b: b.id };
});

// A purchase from supplier B, who has no price on file, stands for one brought in from the old tool.
const order = (price?: number, priceReason?: string, supplierId = ids.a) => createPurchaseOrder({ supplierId, segment: "NON_AUTOMOTIVE", lines: [{ itemId: ids.item, qty: 100, price }], priceReason, userId: by.id, userName: by.name, imported: supplierId === ids.b }, db);
const note = (poId: string) => db.poAmendment.findUnique({ where: { poId_revision: { poId, revision: 0 } } });

/** Goods received: `left` of `qty` still in stock. */
async function receive(poId: string, on: string, qty: number, left: number, qcStatus: "APPROVED" | "PENDING_QC" | "REJECTED" = "APPROVED") {
  const line = await db.purchaseOrderLine.findFirstOrThrow({ where: { poId } });
  const grn = await createGrn({ poId, vehicleNumber: "V", invoiceNumber: "I", lines: [{ poLineId: line.id, qty, supplierLotNo: "L" }] }, db);
  const lot = await db.lot.findFirstOrThrow({ where: { grnLine: { grnId: grn.id } } });
  await db.lot.update({ where: { id: lot.id }, data: { receivedAt: d(on), qcStatus } });
  await db.stockBalance.updateMany({ where: { lotId: lot.id }, data: { qty: left } });
}

describe("what the stock cost", () => {
  it("averages by what is still in stock, and leaves out stock that isn't usable or has no price", async () => {
    await receive((await order()).id, "2026-10-01", 100, 10); // 100 each, mostly used up
    await receive((await order(120, "", ids.b)).id, "2026-11-01", 50, 30);
    await receive((await order(500, "", ids.b)).id, "2026-09-01", 10, 10, "REJECTED");
    const open = await db.lot.create({ data: { lotNumber: "OPEN", itemId: ids.item, supplierLotNo: "-", receivedQty: 5, qcStatus: "APPROVED" } });
    await db.stockBalance.create({ data: { lotId: open.id, locationId: ids.loc, qty: 5 } });
    const p = (await stockPrices(db)).get(ids.item)!;
    expect(p.stock).toEqual({ qty: 45, unpriced: 5, avg: 115, value: 4600 }); // (10 x 100 + 30 x 120) / 40
    expect(p.last).toEqual({ price: 120, on: "2026-11-01", supplier: "B Co" });
  });

  it("lists every purchase, averages the last 12 months by quantity, and draws one line per supplier", async () => {
    await receive((await order()).id, "2025-01-10", 100, 0); // older than a year
    await receive((await order(110, "Freight went up")).id, "2026-10-01", 60, 0);
    await receive((await order(120, "", ids.b)).id, "2026-11-01", 20, 0);
    const r = await itemPurchases(ids.item, db, d("2026-12-19"));
    expect(r.bought).toEqual({ qty: 80, avg: 112.5 });
    expect(r.purchases.map((p) => [p.on, p.supplier, p.qty, p.price])).toEqual([["2026-11-01", "B Co", 20, 120], ["2026-10-01", "A Co", 60, 110], ["2025-01-10", "A Co", 100, 100]]);
    expect(r.series.map((s) => [s.name, s.points.map((p) => p.price)])).toEqual([["B Co", [120]], ["A Co", [100, 110]]]);
  });
});

describe("a PO at a price other than the one on file", () => {
  it("needs a reason, tells the admin, and leaves the price on file alone", async () => {
    await expect(order(130)).rejects.toThrow(/RM isn't the supplier's price on file/);
    const po = await order(130, "Urgent, next-day delivery");
    expect(po.status).toBe("APPROVED"); // not held up
    expect(await note(po.id)).toMatchObject({ reason: "Urgent, next-day delivery", createdBy: "Asha", reviewedAt: null, changes: [{ code: "RM", before: { price: 100 }, after: { price: 130 } }] });
    expect(Number((await db.priceMaster.findFirstOrThrow()).price)).toBe(100);
  });

  it("only takes what the supplier has a price on file for", async () => {
    const po = () => createPurchaseOrder({ supplierId: ids.b, segment: "NON_AUTOMOTIVE", lines: [{ itemId: ids.item, qty: 1, price: 90 }] }, db);
    await expect(po()).rejects.toThrow(/B Co has no price on file for RM/);
    await db.priceMaster.create({ data: { itemId: ids.item, supplierId: ids.b, price: 90 } });
    expect((await po()).status).toBe("APPROVED");
  });

  it("asks nothing at the price on file, or for an imported PO", async () => {
    for (const po of [await order(), await order(100)]) expect(await note(po.id)).toBeNull();
    const po = await db.$transaction((tx) => createPurchaseOrderIn(tx, { supplierId: ids.a, segment: "NON_AUTOMOTIVE", imported: true, lines: [{ itemId: ids.item, qty: 1, price: 90 }] }));
    expect(await note(po.id)).toBeNull();
  });

  it("can be changed again: a new price needs a new reason, other edits don't, and the price on file clears it", async () => {
    const po = await order(130, "Urgent, next-day delivery"), line = { itemId: ids.item, qty: 100, price: 130 };
    await db.poAmendment.updateMany({ data: { reviewedAt: new Date() } });
    expect((await updatePurchaseOrder(po.id, [{ ...line, qty: 80 }], db)).priceNoted).toBe(false);
    expect((await note(po.id))!.reviewedAt).not.toBeNull(); // the admin isn't asked twice
    await expect(updatePurchaseOrder(po.id, [{ ...line, price: 140 }], db)).rejects.toThrow(/price on file/);
    expect((await updatePurchaseOrder(po.id, [{ ...line, price: 140 }], db, undefined, { reason: "Supplier raised it again", by })).priceNoted).toBe(true);
    expect(await note(po.id)).toMatchObject({ reason: "Supplier raised it again", reviewedAt: null });
    await updatePurchaseOrder(po.id, [{ ...line, price: 100 }], db);
    expect(await note(po.id)).toBeNull();
  });

  it("can still be amended after part of it arrived, and the stock takes the corrected price", async () => {
    const po = await order();
    await receive(po.id, "2026-11-01", 40, 40);
    await expect(updatePurchaseOrder(po.id, [{ itemId: ids.item, qty: 100, price: 105 }], db)).rejects.toThrow();
    const r = await amendPurchaseOrder(po.id, [{ itemId: ids.item, qty: 100, price: 105 }], "Invoice came at 105", by, db);
    expect(r.amendment.revision).toBe(1);
    expect((await stockPrices(db)).get(ids.item)!.stock.avg).toBe(105);
  });
});

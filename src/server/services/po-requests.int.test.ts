import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createGrn, createPurchaseOrder } from "./inventory";
import { itemPlan } from "./item-plan";
import { createPosFromPlan, planMrp } from "./mrp";
import { poRequests } from "./po-requests";
import { cancelPurchaseOrder, markPoSent, updatePurchaseOrder } from "./purchase";

// The Planner's half of the approval step: asking, what the plan does while a request waits, and seeing a rejection. The Store
// Incharge's decision is written straight to the row here, with the fields agreed for it.

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

const TODAY = new Date("2026-10-20T08:00:00Z");
const opts = { horizonDays: 30, scrapPct: 0, today: TODAY };
const d = (s: string) => new Date(`${s}T00:00:00Z`);
let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of [
    "DemandLine", "DemandImport", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "BomLine", "Bom", "StockTransaction",
    "StockBalance", "Lot", "PlanSlot", "Mould", "Machine", "Location", "Warehouse", "Customer", "Supplier", "Item",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const mould = await db.mould.create({ data: { code: "MLD", name: "Clip", cavities: 4, runnerWeightG: 8 } });
  const fg = await db.item.create({ data: { code: "FG-CLIP", name: "Clip", category: "FG", uom: "NOS" } });
  const ins = await db.item.create({ data: { code: "INS", name: "Insert", category: "BOP", uom: "NOS", reorderPoint: 100, maxStock: 1000 } });
  const cust = await db.customer.create({ data: { code: "IND", name: "Ind Co", segment: "NON_AUTOMOTIVE", labelFormat: "GENERIC" } });
  const cheap = await db.supplier.create({ data: { code: "CHEAP", name: "Cheap Co", leadTimeDays: 14 } });
  const quick = await db.supplier.create({ data: { code: "QUICK", name: "Quick Co", leadTimeDays: 3 } });
  const old = await db.supplier.create({ data: { code: "OLD", name: "Old Co", leadTimeDays: 20 } });
  ids = { fg: fg.id, ins: ins.id, cust: cust.id, cheap: cheap.id, quick: quick.id, old: old.id };
  await db.priceMaster.createMany({ data: [{ itemId: ins.id, supplierId: quick.id, price: 4 }, { itemId: ins.id, supplierId: cheap.id, price: 3 }] });
  await db.bom.create({ data: { fgItemId: fg.id, mouldId: mould.id, partWeightG: 10, lines: { create: [{ itemId: ins.id, kind: "BOP", qtyPerPart: 2 }] } } });
  await db.demandLine.create({ data: { customerId: cust.id, fgItemId: fg.id, qty: 500, dueDate: d("2026-11-10"), type: "FIRM", customerRef: "CPO-1" } });
});

const ask = () => createPosFromPlan({ selections: [{ itemId: ids.ins }], opts, userId: "u1", userName: "Asha", needsApproval: true }, db);
const insRow = async () => (await planMrp(opts, db)).rows.find((r) => r.code === "INS")!;
const reject = (id: string, reason: string) => db.purchaseOrder.update({ where: { id }, data: { status: "REJECTED", rejectReason: reason, decidedBy: "Ravi", decidedAt: new Date() } });

describe("asking for a supplier order", () => {
  it("waits for approval, can't be received, and isn't asked for twice", async () => {
    const before = await insRow();
    expect(before).toMatchObject({ suggested: 2002, waiting: 0 }); // 501 parts take 1002; refilled to the 1000 maximum
    const [po] = await ask();
    expect(po).toMatchObject({ status: "PENDING_APPROVAL", requestedBy: "Asha", decidedAt: null });
    expect(await insRow()).toMatchObject({ suggested: 0, waiting: 2002, onOrder: 0, projected: 1000 });
    await expect(ask()).rejects.toThrow(/no longer needs ordering/);
    await expect(createGrn({ poId: po.id, vehicleNumber: "V", invoiceNumber: "I", lines: [{ poLineId: po.lines[0].id, qty: 1, supplierLotNo: "L" }] }, db)).rejects.toThrow(/waiting for approval/);
  });

  it("comes back to the buy list with the reason when rejected, until it is asked for again", async () => {
    const [po] = await ask();
    await reject(po.id, "We have two drums outside");
    const row = await insRow();
    expect(row).toMatchObject({ suggested: 2002, waiting: 0 });
    expect(row.rejected).toMatchObject({ poNumber: po.poNumber, reason: "We have two drums outside", by: "Ravi" });
    await expect(cancelPurchaseOrder(po.id, db)).rejects.toThrow(/was rejected/);

    const [second] = await ask();
    await cancelPurchaseOrder(second.id, db); // taking the new request back leaves the old rejection standing
    expect((await insRow()).rejected?.reason).toBe("We have two drums outside");
    const [third] = await ask();
    await db.purchaseOrder.update({ where: { id: third.id }, data: { status: "APPROVED", decidedAt: new Date(), decidedBy: "Ravi" } });
    expect(await insRow()).toMatchObject({ suggested: 0, onOrder: 2002, waiting: 0, rejected: null });
  });

  it("lists requests with the waiting ones first, and leaves out orders that never needed approval", async () => {
    await createPurchaseOrder({ supplierId: ids.cheap, segment: "NON_AUTOMOTIVE", lines: [{ itemId: ids.ins, qty: 5 }] }, db);
    const [a] = await ask();
    await reject(a.id, "Too much");
    const [b] = await ask();
    const list = await poRequests(db);
    expect(list.map((r) => [r.id, r.status, r.reason])).toEqual([[b.id, "WAITING", null], [a.id, "REJECTED", "Too much"]]);
    expect(list[0]).toMatchObject({ askedBy: "Asha", supplier: "Cheap Co", lines: [{ code: "INS", itemId: ids.ins }] });
  });
});

describe("changing an approved order", () => {
  const line = (qty: number) => [{ itemId: ids.ins, qty, price: 3, expectedDate: d("2026-11-01") }];
  const approved = async () => {
    const po = await createPurchaseOrder({ supplierId: ids.cheap, segment: "NON_AUTOMOTIVE", lines: line(100) }, db);
    await db.purchaseOrder.update({ where: { id: po.id }, data: { decidedAt: new Date(), decidedBy: "Ravi", decidedById: "r1" } });
    await markPoSent(po.id, db);
    return po;
  };

  it("goes back for approval when the Planner changes it, and must be sent to the supplier again", async () => {
    const po = await approved();
    const after = await updatePurchaseOrder(po.id, line(500), db, { name: "Asha" });
    expect(after).toMatchObject({ status: "PENDING_APPROVAL", requestedBy: "Asha", decidedAt: null, decidedBy: null, decidedById: null, sentAt: null });
    expect(Number(after.lines[0].qty)).toBe(500);
    expect((await poRequests(db)).map((r) => r.status)).toEqual(["WAITING"]);
  });

  it("stays approved when nothing changed, or when the person may approve orders", async () => {
    const po = await approved();
    expect(await updatePurchaseOrder(po.id, line(100), db, { name: "Asha" })).toMatchObject({ status: "APPROVED", decidedBy: "Ravi" });
    expect(await updatePurchaseOrder(po.id, line(500), db)).toMatchObject({ status: "APPROVED" });
  });
});

describe("itemPlan", () => {
  const past = async (supplierId: string, n: string, ordered: string, received: string | null) => {
    const po = await db.purchaseOrder.create({ data: { poNumber: n, supplierId, status: received ? "CLOSED" : "APPROVED", createdAt: d(ordered), lines: { create: { itemId: ids.ins, qty: 100, receivedQty: received ? 100 : 0, price: 3 } } }, include: { lines: true } });
    if (received) await db.grn.create({ data: { grnNumber: `G-${n}`, poId: po.id, createdAt: d(received), lines: { create: { poLineId: po.lines[0].id } } } });
  };

  it("shows customer orders with what each takes, inside the plan's window only", async () => {
    await db.demandLine.create({ data: { customerId: ids.cust, fgItemId: ids.fg, qty: 900, dueDate: d("2027-03-01"), type: "FIRM" } });
    await db.demandLine.create({ data: { customerId: ids.cust, fgItemId: ids.fg, qty: 300, shippedQty: 200, dueDate: d("2026-10-10"), type: "FIRM" } });
    const p = await itemPlan(ids.ins, opts, db);
    await db.demandLine.create({ data: { customerId: ids.cust, fgItemId: ids.fg, qty: 50, dueDate: d("2026-11-02"), type: "FIRM", customerRef: "CPO-1/W1" } }); // a week of the same PO
    const q = await itemPlan(ids.ins, opts, db);
    expect(p.usage.map((u) => [u.partCodes, u.customer, u.customerPo, u.parts, u.uses])).toEqual([[["FG-CLIP"], "Ind Co", "CPO-1", 500, 1000], [["FG-CLIP"], "Ind Co", null, 100, 200]]);
    expect(p.usesTotal).toBe(1200);
    expect([q.usage.length, q.usage[0].parts, q.usage[0].uses, q.usage[0].firstDue]).toEqual([2, 550, 1100, d("2026-11-02")]);
    expect((await itemPlan(ids.fg, opts, db)).usage.map((u) => u.uses)).toEqual([550, 100]); // a part: the orders themselves
  });

  it("averages real delivery times per supplier, and falls back to the set time", async () => {
    await past(ids.cheap, "P1", "2026-08-01", "2026-08-11");
    await past(ids.cheap, "P2", "2026-09-01", "2026-09-13");
    await past(ids.old, "P3", "2026-07-01", "2026-07-06");
    await past(ids.cheap, "P4", "2026-10-15", null);
    const p = await itemPlan(ids.ins, opts, db);
    expect(p.suppliers.map((s) => [s.name, s.price, s.actualDays, s.deliveries, s.leadTimeDays])).toEqual([["Cheap Co", 3, 11, 2, 14], ["Quick Co", 4, null, 0, 3], ["Old Co", null, 5, 1, 20]]);
    expect(p.orders.map((o) => [o.poNumber, o.days])).toEqual([["P4", null], ["P2", 12], ["P1", 10], ["P3", 5]]);
    expect(p.coming.map((o) => o.poNumber)).toEqual(["P4"]);
  });

  it("counts the delivery time from approval, and copes with an item never ordered", async () => {
    expect(await itemPlan(ids.ins, opts, db)).toMatchObject({ orders: [], coming: [] });
    await past(ids.quick, "P5", "2026-09-01", "2026-09-10");
    await db.purchaseOrder.update({ where: { poNumber: "P5" }, data: { decidedAt: d("2026-09-06") } });
    expect((await itemPlan(ids.ins, opts, db)).suppliers.find((s) => s.name === "Quick Co")!.actualDays).toBe(4);
    await expect(itemPlan("nope", opts, db)).rejects.toThrow(/doesn't exist/);
  });
});

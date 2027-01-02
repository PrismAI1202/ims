import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { shelfState } from "@/lib/store-shelf";
import { resolveAccess, SYSTEM_ROLES } from "@/server/auth/permissions";
import { shelfItemDetail, storeShelves } from "./store-shelf";
import { bomsToFinish, saveBomDraft } from "./bom-drafts";
import { listOrders } from "./orders";
import { partnersToComplete, supplierRows } from "./partners";
import { workCounts, workOfOrders } from "./work-counts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;
beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of [
    "PoAmendment", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "StockCountLine", "StockCount", "IssueLine",
    "MaterialRequestLine", "MaterialRequest", "ProductionLotUse", "StockTransaction", "StockBalance", "FgBox", "Lot", "PlanSlot", "DemandLine", "Customer", "Supplier",
    "BomDraft", "PartRequest", "Location", "Warehouse", "Item", "AppSetting",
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

  it("counts for the menu what waits, for whoever can do it", async () => {
    await lotIn("LOT-A", ids.resin, ids.rm, 40); // below the minimum
    await lotIn("LOT-B", ids.resin, ids.stg, 10); // to count and store
    await lotIn("LOT-C", ids.resin, ids.stg, 500, { qcStatus: "PENDING_QC" }); // QA's, not the store's
    await db.purchaseOrder.create({ data: { poNumber: "PO-W", supplierId: ids.sup, segment: "NON_AUTOMOTIVE", status: "PENDING_APPROVAL" } });
    const as = (key: string) => workCounts(resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!), db);
    const rest = { grn: 0, production: 0, fg: 0, maintenance: 0, planning: 0, demand: 0 };
    expect(await as("STORE_INCHARGE")).toEqual({ stock: 2, requests: 0, orders: 1, quality: 0, mrp: 1, bom: 0, masters: 0, partners: 0, ...rest }); // and the resin to buy
    expect(await as("QA_INSPECTOR")).toEqual({ stock: 0, requests: 0, orders: 0, quality: 0, mrp: 0, bom: 0, masters: 0, partners: 0, ...rest, grn: 1 });
    expect(await as("PLANNER")).toEqual({ stock: 0, requests: 0, orders: 0, quality: 0, mrp: 1, bom: 0, masters: 0, partners: 0, ...rest });
    // What the planner requested waits on Materials to buy, not on Orders, and only for whoever raises the orders.
    await db.buyRequest.create({ data: { requestNumber: "BR-T", lines: { create: { itemId: ids.part, qty: 5 } } } });
    expect(await as("STORE_INCHARGE")).toMatchObject({ orders: 1, mrp: 2 });
    expect(await as("PLANNER")).toMatchObject({ orders: 0, mrp: 1 });
  });

  it("counts late supplier POs, and customer POs overdue or at risk, for whoever follows them", async () => {
    const day = (n: number) => new Date(Date.now() + n * 86_400_000);
    const po = (poNumber: string, due: number, receivedQty = 0, status: "APPROVED" | "CLOSED" = "APPROVED") => db.purchaseOrder.create({ data: { poNumber, supplierId: ids.sup, segment: "NON_AUTOMOTIVE", status, lines: { create: [0, 1].map(() => ({ itemId: ids.resin, qty: 100, receivedQty, price: 90, expectedDate: day(due) })) } } });
    await po("PO-LATE", -3, 40); await po("PO-DUE", 3); await po("PO-HERE", -3, 100); await po("PO-OLD", -30, 0, "CLOSED");
    const line = (customerRef: string, due: number) => db.demandLine.create({ data: { customerId: ids.cust, fgItemId: ids.part, dueDate: day(due), qty: 50, type: "FIRM", customerRef } });
    await line("CPO-1", -5); await line("CPO-2", 5); await line("CPO-3", 60); // overdue, at risk (due soon, nothing planned), far off
    const who = (key: string) => resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!);
    const none = { toApprove: 0, late: 0, overdue: 0, atRisk: 0, loading: 0, toClose: 0 };
    expect(await workOfOrders(who("PLANNER"), db)).toEqual({ ...none, late: 1, overdue: 1, atRisk: 1 });
    expect(await workOfOrders(who("STORE_INCHARGE"), db)).toEqual({ ...none, late: 1 });
    expect(await workOfOrders(who("DISPATCH_OFFICER"), db)).toEqual({ ...none, overdue: 1, atRisk: 1 });
    expect((await listOrders(db)).filter((o) => o.type === "PO" && o.state === "overdue").map((o) => o.number)).toEqual(["PO-LATE"]);
  });

  it("counts BOM drafts and the planner's requests once each, for whoever makes BOMs", async () => {
    const ask = (code: string) => db.partRequest.create({ data: { code, name: code } });
    const a = await ask("NEW-1"); await ask("NEW-2");
    await saveBomDraft({ kind: "PART", code: "NEW-1", name: "New 1", data: { requestId: a.id } }, db); // the first request, started
    await saveBomDraft({ kind: "MASTER", code: "ASM-1", name: "Assembly", data: {} }, db);
    const left = await bomsToFinish(db);
    expect([left.count, left.drafts.length, left.requests.map((r) => !!r.draftId)]).toEqual([3, 2, [true, false]]);
    const as = (key: string) => workCounts(resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!), db);
    expect((await as("ADMIN")).bom).toBe(3);
    expect((await as("QA_INSPECTOR")).bom).toBe(0); // reads BOMs, doesn't make them
  });

  it("counts customers and suppliers with details missing, for whoever edits the list", async () => {
    const all = { contactName: "Asha", phone: "+91 1", email: "a@example.com", address: "Pune", gstin: "27ABCDE1234F1Z5" };
    const as = async (key: string) => (await workCounts(resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!), db)).partners;
    expect(await as("ADMIN")).toBe(2);
    await db.customer.update({ where: { id: ids.cust }, data: all }); await db.supplier.update({ where: { id: ids.sup }, data: all });
    expect(await partnersToComplete(db)).toEqual({ suppliers: 1, customers: 0 }); // the supplier has no item with a price yet
    expect((await supplierRows(30, db))[0].missing).toEqual(["items they supply"]);
    await db.priceMaster.create({ data: { itemId: ids.resin, supplierId: ids.sup, price: 90 } });
    expect(await as("ADMIN")).toBe(0);
    await db.supplier.create({ data: { code: "OLD", name: "Old", active: false } });
    expect(await as("ADMIN")).toBe(0);
    await db.supplier.create({ data: { code: "NEW", name: "New" } });
    expect([await as("ADMIN"), await as("PLANNER")]).toEqual([1, 0]);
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

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { SYSTEM_ROLES, resolveAccess } from "@/server/auth/permissions";
import { createGrn, createPurchaseOrder } from "./inventory";
import { approvePoRequest, rejectPoRequest } from "./po-approval";
import { poRequests } from "./po-requests";
import { cancelPurchaseOrder } from "./purchase";

// The Store Incharge's half of supplier order approval: approve, or reject with a reason, exactly once.

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

const store = { id: "store-1", name: "Ravi" };
let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["PoAmendment", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "StockTransaction", "StockBalance", "Lot", "Location", "Warehouse", "Supplier", "Item"]) {
    await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  }
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  await db.location.create({ data: { code: "STG-01", rack: "STG", shelf: "01", bin: "01", type: "STAGING", warehouseId: wh.id } });
  const resin = await db.item.create({ data: { code: "RM-PP", name: "PP resin", category: "RM_RESIN", uom: "KG" } });
  const sup = await db.supplier.create({ data: { code: "SUP", name: "Polymers Ltd", leadTimeDays: 7 } });
  await db.priceMaster.create({ data: { itemId: resin.id, supplierId: sup.id, price: 90 } });
  ids = { resin: resin.id, sup: sup.id };
});

const ask = () => createPurchaseOrder({ supplierId: ids.sup, segment: "NON_AUTOMOTIVE", lines: [{ itemId: ids.resin, qty: 500, price: 90 }], userId: "planner", userName: "Asha", needsApproval: true }, db);
const receive = (po: Awaited<ReturnType<typeof ask>>) =>
  createGrn({ poId: po.id, vehicleNumber: "V", invoiceNumber: "I", lines: [{ poLineId: po.lines[0].id, qty: 10, supplierLotNo: "H" }] }, db);

describe("approving a supplier order", () => {
  it("makes it receivable and records who decided and when", async () => {
    const po = await ask();
    await expect(receive(po)).rejects.toThrow(/waiting for approval/);
    await approvePoRequest(po.id, store, db);
    const after = await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(after).toMatchObject({ status: "APPROVED", decidedById: "store-1", decidedBy: "Ravi", rejectReason: null });
    expect(after.decidedAt).toBeInstanceOf(Date);
    await expect(receive(po)).resolves.toBeTruthy();
  });

  it("can't be decided twice, and changes nothing the second time", async () => {
    const po = await ask();
    await approvePoRequest(po.id, store, db);
    const first = await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    await expect(approvePoRequest(po.id, { id: "other", name: "Other" }, db)).rejects.toThrow(/already been decided/);
    await expect(rejectPoRequest(po.id, "Too late to change", { id: "other", name: "Other" }, db)).rejects.toThrow(/already been decided/);
    expect(await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).toEqual(first);
  });

  it("says so politely when the planner cancelled the request", async () => {
    const po = await ask();
    await cancelPurchaseOrder(po.id, db);
    await expect(approvePoRequest(po.id, store, db)).rejects.toThrow(/cancelled by the planner/);
  });
});

describe("rejecting a supplier order", () => {
  it("needs a reason of at least 5 characters, and names the field", async () => {
    const po = await ask();
    for (const reason of ["", "   ", "no"]) {
      await expect(rejectPoRequest(po.id, reason, store, db)).rejects.toMatchObject({ fields: ["reason"] });
    }
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe("PENDING_APPROVAL");
  });

  it("is final, can't be received, and the planner sees the reason", async () => {
    const po = await ask();
    await rejectPoRequest(po.id, "  Order 300 kg, not 500  ", store, db);
    const after = await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(after).toMatchObject({ status: "REJECTED", rejectReason: "Order 300 kg, not 500", decidedBy: "Ravi" });
    await expect(receive(po)).rejects.toThrow();
    await expect(approvePoRequest(po.id, store, db)).rejects.toThrow(/already been decided \(rejected\)/);
    const [req] = await poRequests(db);
    expect(req).toMatchObject({ poNumber: po.poNumber, status: "REJECTED", reason: "Order 300 kg, not 500", decidedBy: "Ravi" });
  });
});

describe("who may decide", () => {
  it("is the Store Incharge, not the Planner", () => {
    const role = (key: string) => resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!);
    expect(role("STORE_INCHARGE").permissions).toContain("po.approve");
    expect(role("PLANNER").permissions).not.toContain("po.approve");
  });
});

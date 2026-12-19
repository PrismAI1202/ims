import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { customerPage, customerRows, supplierPage, supplierRows } from "./partners";
import { createSupplier, updateSupplier } from "./masters";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

const NOW = new Date("2026-12-19T08:00:00Z");
const d = (s: string) => new Date(`${s}T09:00:00Z`);
let resin: string, part: string, sup: string, cus: string, n = 0;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["PriceChange", "ReturnToVendor", "Grn", "PurchaseOrder", "DemandLine", "ReturnableLedger", "DispatchLine", "Dispatch", "FgBox", "Lot", "Customer", "PriceMaster", "Item", "Supplier"]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const base = { minStock: 0, maxStock: 0, reorderPoint: 0 };
  sup = (await db.supplier.create({ data: { code: "S1", name: "Supplier One", leadTimeDays: 7 } })).id;
  resin = (await db.item.create({ data: { code: "RM-1", name: "Resin", category: "RM_RESIN", ...base } })).id;
  part = (await db.item.create({ data: { code: "FG-1", name: "Clip", category: "FG", uom: "NOS", unitPrice: 4, ...base } })).id;
  await db.priceMaster.create({ data: { itemId: resin, supplierId: sup, price: 100 } });
  cus = (await db.customer.create({ data: { code: "C1", name: "Customer One", segment: "AUTOMOTIVE" } })).id;
});

async function po(o: { raised: string; sent?: string; due: string; qty?: number; got?: [string, number][]; status?: "APPROVED" | "PARTIAL" | "CLOSED" | "CANCELLED" | "PENDING_APPROVAL" }) {
  const got = o.got ?? [], qty = o.qty ?? 10;
  const p = await db.purchaseOrder.create({
    data: { poNumber: `P${++n}`, supplierId: sup, status: o.status ?? "CLOSED", createdAt: d(o.raised), sentAt: o.sent ? d(o.sent) : null, lines: { create: [{ itemId: resin, qty, receivedQty: got.reduce((a, g) => a + g[1], 0), price: 100, expectedDate: d(o.due) }] } },
    include: { lines: true },
  });
  for (const [on, q] of got) {
    const g = await db.grn.create({ data: { grnNumber: `G${++n}`, poId: p.id, createdAt: d(on), lines: { create: [{ poLineId: p.lines[0].id }] } }, include: { lines: true } });
    await db.lot.create({ data: { lotNumber: `L${++n}`, itemId: resin, grnLineId: g.lines[0].id, supplierLotNo: "H", receivedQty: q, receivedAt: d(on), qcStatus: "APPROVED" } });
  }
  return p;
}

describe("suppliers", () => {
  it("measures delivery from the day the PO was sent to the last part delivery", async () => {
    await po({ raised: "2026-12-01", sent: "2026-12-03", due: "2026-12-10", got: [["2026-12-08", 4], ["2026-12-12", 6]] }); // 9 days, late
    await po({ raised: "2026-12-01", due: "2026-12-08", got: [["2026-12-08", 10]] }); // 7 days, on time
    await po({ raised: "2026-11-25", due: "2026-12-05", got: [["2026-12-05", 10]] }); // 10 days, on time
    const p = (await supplierPage(sup, 30, db, NOW))!;
    expect(p.usual).toEqual({ days: 9, deliveries: 3 });
    expect(p.onTime).toEqual({ pct: 67, onTime: 2, due: 3 });
    expect(p.items[0].last).toEqual({ days: 9, on: "2026-12-12" });
    expect(p.received).toEqual({ deliveries: 4, value: 3000 });
  });

  it("follows the period for what was ordered, and leaves out cancelled and unapproved POs", async () => {
    await po({ raised: "2026-12-10", due: "2026-12-30", status: "APPROVED" });
    await po({ raised: "2026-10-01", due: "2026-10-10", got: [["2026-10-09", 10]] });
    await po({ raised: "2026-12-10", due: "2026-12-30", status: "CANCELLED" });
    await po({ raised: "2026-12-10", due: "2026-12-30", status: "PENDING_APPROVAL" });
    const [short] = await supplierRows(30, db, NOW), [long] = await supplierRows(90, db, NOW);
    expect([short.orderedPos, short.orderedValue, long.orderedPos]).toEqual([1, 1000, 2]);
    expect(short.usual.deliveries).toBe(1); // "usual" keeps looking at the last year
  });

  it("shows what is still to come, late ones first with the days late", async () => {
    await po({ raised: "2026-12-10", due: "2026-12-22", status: "APPROVED" });
    await po({ raised: "2026-12-01", due: "2026-12-15", status: "PARTIAL", got: [["2026-12-14", 4]] });
    const p = (await supplierPage(sup, 30, db, NOW))!;
    expect(p.coming.map((c) => [c.due, c.daysLate, c.lines[0].toCome])).toEqual([["2026-12-15", 4, 6], ["2026-12-22", 0, 10]]);
    expect(p.items[0]).toMatchObject({ toCome: 16, nextDue: "2026-12-15", late: true });
    expect((await supplierRows(30, db, NOW))[0]).toMatchObject({ openPos: 2, latePos: 1 });
  });

  it("keeps contact details, checks them, and can clear them", async () => {
    const f = { code: "S2", name: "Supplier Two", leadTimeDays: "5" };
    const s = await createSupplier({ ...f, phone: "+91 98765 43210", email: "a@b.in", address: "Plot 4" }, db);
    expect(s).toMatchObject({ phone: "+91 98765 43210", address: "Plot 4", gstin: null });
    await expect(updateSupplier(s.id, { ...f, phone: "call me" }, db)).rejects.toThrow(/phone number/);
    expect((await updateSupplier(s.id, { ...f, phone: "", email: "" }, db)).phone).toBeNull();
  });
});

describe("customers", () => {
  const order = (due: string, qty: number, shippedQty: number, type: "FIRM" | "FORECAST" = "FIRM") => db.demandLine.create({ data: { customerId: cus, fgItemId: part, dueDate: new Date(`${due}T00:00:00Z`), qty, shippedQty, type } });
  const ship = (on: string, qty: number, unitPrice = 4) => db.dispatch.create({ data: { dcNumber: `D${++n}`, customerId: cus, status: "DISPATCHED", dispatchedAt: d(on), lines: { create: [{ itemId: part, qty, unitPrice }] } } });

  it("adds up what is to ship, overdue and shipped, and judges on-time by the due date", async () => {
    await order("2026-12-05", 100, 100); await order("2026-12-10", 100, 100); await order("2026-12-15", 50, 20); await order("2026-12-28", 200, 0); await order("2026-12-28", 999, 0, "FORECAST");
    await ship("2026-12-04", 100); await ship("2026-12-12", 120, 5); // the second order is complete two days late
    const [r] = await customerRows(30, db, NOW);
    expect(r).toMatchObject({ toShip: 230, overdueQty: 30, overdueLines: 1, nextDue: "2026-12-28", shippedQty: 220, shippedValue: 1000, trips: 2, onTime: { pct: 33, onTime: 1, due: 3 } });
    const p = (await customerPage(cus, 30, db, NOW))!;
    expect(p.parts).toHaveLength(1);
    expect(p.parts[0]).toMatchObject({ price: 4, ownPrice: false, orderedQty: 250, toShip: 230, overdueQty: 30, last: { qty: 120, on: "2026-12-12" } });
  });
  it("is empty, not broken, for a new customer and an unknown one", async () => {
    expect(await customerPage(cus, 30, db, NOW)).toMatchObject({ toShip: 0, parts: [], onTime: { pct: null } });
    expect(await customerPage("nope", 30, db, NOW)).toBeNull();
    expect(await supplierPage("nope", 30, db, NOW)).toBeNull();
  });
});

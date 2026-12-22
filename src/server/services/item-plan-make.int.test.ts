import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, expect, it } from "vitest";
import { itemPlan } from "./item-plan";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

const DAY = 86_400_000, now = new Date("2026-12-21T06:00:00Z"), at = (n: number) => new Date(now.getTime() + n * DAY);
let fg: string, resin: string;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["PlanSlot", "BomLine", "Bom", "Mould", "Machine", "StockBalance", "Lot", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "DemandLine", "CustomerPo", "Customer", "Supplier", "Location", "Warehouse", "Item", "AppSetting"])
    await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  fg = (await db.item.create({ data: { code: "FG-1", name: "Cap", category: "FG", uom: "PCS" } })).id;
  resin = (await db.item.create({ data: { code: "RM-1", name: "PP", category: "RM_RESIN", uom: "KG" } })).id;
  const mould = await db.mould.create({ data: { code: "MD-1", name: "Cap mould", cavities: 2, idealCycleSec: 36, minTonnage: 100 } });
  await db.bom.create({ data: { fgItemId: fg, mouldId: mould.id, partWeightG: 10, lines: { create: [{ itemId: resin, kind: "RESIN", pct: 100 }] } } });
  const machine = await db.machine.create({ data: { code: "M-1", name: "M-1", tonnage: 150 } });
  const c = await db.customer.create({ data: { code: "C", name: "Acme", segment: "NON_AUTOMOTIVE" } });
  await db.demandLine.createMany({ data: [
    { customerId: c.id, fgItemId: fg, dueDate: at(9), qty: 500, type: "FIRM", customerRef: "P2" },
    { customerId: c.id, fgItemId: fg, dueDate: at(4), qty: 300, type: "FIRM", customerRef: "P1" },
    { customerId: c.id, fgItemId: fg, dueDate: at(20), qty: 900, type: "FORECAST", customerRef: "P1" },
  ] });
  const slot = { machineId: machine.id, mouldId: mould.id, fgItemId: fg, startAt: at(1) };
  await db.planSlot.createMany({ data: [{ ...slot, qty: 400, endAt: at(2) }, { ...slot, startAt: at(2), qty: 1000, endAt: at(3), forStock: true }] });
  const s = await db.supplier.create({ data: { code: "S", name: "Sup", leadTimeDays: 5 } });
  for (const [poNumber, status, qty, n] of [["PO-1", "APPROVED", 40, 6], ["PO-2", "PENDING_APPROVAL", 25, 8], ["PO-3", "CLOSED", 99, 3]] as const)
    await db.purchaseOrder.create({ data: { poNumber, status, segment: "NON_AUTOMOTIVE", supplierId: s.id, lines: { create: [{ itemId: resin, qty, price: 1, expectedDate: at(n), receivedQty: poNumber === "PO-1" ? 10 : 0 }] } } });
});

it("shows a product's deliveries by date, covered in that order, and never by a job made for stock", async () => {
  const p = await itemPlan(fg, { horizonDays: 30, scrapPct: 0, qty: 400, today: now }, db);
  expect(p!.make!.deliveries.map((d) => [d.customerPo, d.open, d.planned, d.left, d.estimate])).toEqual([["P1", 300, 300, 0, false], ["P2", 500, 100, 400, false], ["P1", 900, 0, 900, true]]);
  expect(p!.make!.deliveries[0].ready).toEqual(at(2));
});

it("lists the raw materials for the quantity, and what is on its way with its date", async () => {
  const { make } = (await itemPlan(fg, { horizonDays: 30, scrapPct: 0, qty: 400, today: now }, db))!;
  expect(make!.materials).toMatchObject([{ code: "RM-1", have: 0, coming: [{ qty: 30, on: at(6), waiting: false }, { qty: 25, on: at(8), waiting: true }] }]);
  expect(make!.materials[0].needs).toBeCloseTo(4); // 400 parts x 10 g
  expect(make!.minutes).toBe(202); // 400 at 18 s each on a machine running 85% of the time, plus an hour to change the mould
});

it("has no product part for a raw material", async () => {
  expect((await itemPlan(resin, { horizonDays: 30, scrapPct: 2, today: now }, db))!.make).toBeNull();
});

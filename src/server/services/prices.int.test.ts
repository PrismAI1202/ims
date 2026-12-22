import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createPurchaseOrder } from "./inventory";
import { createItemWithSupplier, saveItemWithSuppliers, syncSupplierCatalogue, updateItem } from "./masters";
import { applyDuePrices, buyingHistory, decidePrice, priceLog, proposePrice, sellingHistory, sellingPrices, sellKey, waitingPrices, withdrawPrice, type ProposeInput } from "./prices";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

const NOW = new Date("2026-12-19T08:00:00Z");
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const store = { id: "u-store", name: "Store" }, admin = { id: "u-admin", name: "Admin" }, planner = { id: "u-plan", name: "Planner" };
let resin: string, part: string, sup: string, cus: string, other: string;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["PriceChange", "PurchaseOrder", "DemandLine", "DispatchLine", "Dispatch", "Customer", "PriceMaster", "Item", "Supplier"]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const base = { minStock: 0, maxStock: 0, reorderPoint: 0 };
  sup = (await db.supplier.create({ data: { code: "S1", name: "Supplier One" } })).id;
  resin = (await db.item.create({ data: { code: "RM-1", name: "Resin", category: "RM_RESIN", ...base } })).id;
  part = (await db.item.create({ data: { code: "FG-1", name: "Clip", category: "FG", uom: "NOS", unitPrice: 4, ...base } })).id;
  await db.priceMaster.create({ data: { itemId: resin, supplierId: sup, price: 100, validFrom: d("2026-10-01") } });
  cus = (await db.customer.create({ data: { code: "C1", name: "Customer One", segment: "AUTOMOTIVE" } })).id;
  other = (await db.customer.create({ data: { code: "C2", name: "Customer Two", segment: "AUTOMOTIVE" } })).id;
});

const buy = (over: Partial<ProposeInput> = {}) => proposePrice({ side: "BUY", itemId: resin, supplierId: sup, price: 112, effectiveFrom: NOW, reason: "Polymer rate went up", by: store, ...over }, db, NOW);
const sell = (over: Partial<ProposeInput> = {}) => proposePrice({ side: "SELL", itemId: part, customerId: cus, price: 5, effectiveFrom: NOW, reason: "Yearly revision", by: planner, ...over }, db, NOW);
const onFile = async () => Number((await db.priceMaster.findFirstOrThrow({ where: { itemId: resin } })).price);
const charged = async (customerId: string, now = NOW) => (await sellingPrices([{ customerId, itemId: part }], db, now)).get(sellKey(customerId, part))?.price;

describe("a supplier price change", () => {
  it("leaves the old price in force until the admin approves, then changes new POs only", async () => {
    const before = await createPurchaseOrder({ supplierId: sup, segment: "NON_AUTOMOTIVE", lines: [{ itemId: resin, qty: 10 }] }, db);
    const c = await buy();
    expect(c).toMatchObject({ status: "PENDING", requestedBy: "Store" });
    expect(Number(c.oldPrice)).toBe(100);
    expect(await onFile()).toBe(100);
    await decidePrice({ id: c.id, approve: true, by: admin }, db, NOW);
    expect(await onFile()).toBe(112);
    const after = await createPurchaseOrder({ supplierId: sup, segment: "NON_AUTOMOTIVE", lines: [{ itemId: resin, qty: 10 }] }, db);
    expect(Number(after.lines[0].price)).toBe(112);
    expect(Number((await db.purchaseOrderLine.findFirstOrThrow({ where: { poId: before.id } })).price)).toBe(100);
  });

  it("is rejected only with a reason, and then changes nothing", async () => {
    const c = await buy();
    await expect(decidePrice({ id: c.id, approve: false, by: admin }, db, NOW)).rejects.toThrow(/why it is rejected/);
    expect(await decidePrice({ id: c.id, approve: false, note: "Ask for last year's rate", by: admin }, db, NOW)).toMatchObject({ status: "REJECTED", decidedBy: "Admin", decisionNote: "Ask for last year's rate" });
    expect(await onFile()).toBe(100);
    await expect(buy({ price: 108 })).resolves.toBeTruthy(); // free to ask again
  });

  it("is decided once, even by two admins at the same moment", async () => {
    const c = await buy();
    const r = await Promise.allSettled([decidePrice({ id: c.id, approve: true, by: admin }, db, NOW), decidePrice({ id: c.id, approve: false, note: "No", by: admin }, db, NOW)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("allows one request at a time, even when two are sent together", async () => {
    const r = await Promise.allSettled([buy({ price: 110 }), buy({ price: 111 })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await waitingPrices(["BUY"], db)).toHaveLength(1);
    expect(await waitingPrices(["SELL"], db)).toHaveLength(0);
  });

  it("needs a real price and a reason, and refuses the price already in force", async () => {
    await expect(buy({ price: 0 })).rejects.toThrow(/above zero/);
    await expect(buy({ price: NaN })).rejects.toThrow(/above zero/);
    await expect(buy({ reason: "  up " })).rejects.toThrow(/reason/);
    await expect(buy({ price: 100 })).rejects.toThrow(/already the price/);
    await expect(buy({ supplierId: "nope" })).rejects.toThrow(/active supplier/);
  });

  it("asks for the first price of an item a supplier doesn't list, and approving it lists the item", async () => {
    const other = await db.supplier.create({ data: { code: "S-NEW", name: "New Co", leadTimeDays: 3 } });
    const c = await buy({ supplierId: other.id, price: 95 });
    expect(c.oldPrice).toBeNull();
    const row = () => db.priceMaster.findFirst({ where: { supplierId: other.id } });
    expect(await row()).toBeNull();
    await decidePrice({ id: c.id, approve: true, by: admin }, db);
    expect(Number((await row())!.price)).toBe(95);
  });

  it("waits for a start date in the future", async () => {
    const c = await buy({ effectiveFrom: d("2027-01-01") });
    await decidePrice({ id: c.id, approve: true, by: admin }, db, NOW);
    expect(await onFile()).toBe(100);
    await applyDuePrices(db, d("2026-12-31"));
    expect(await onFile()).toBe(100);
    await applyDuePrices(db, d("2027-01-01"));
    expect(await onFile()).toBe(112);
  });

  it("does not let an older start date override a newer price", async () => {
    await decidePrice({ id: (await buy()).id, approve: true, by: admin }, db, NOW);
    await decidePrice({ id: (await buy({ price: 105, effectiveFrom: d("2026-12-01") })).id, approve: true, by: admin }, db, NOW);
    expect(await onFile()).toBe(112);
  });

  it("can be withdrawn only by the person who asked", async () => {
    const c = await buy();
    await expect(withdrawPrice(c.id, "someone-else", db)).rejects.toThrow(/your own request/);
    await withdrawPrice(c.id, store.id, db);
    await expect(decidePrice({ id: c.id, approve: true, by: admin }, db, NOW)).rejects.toThrow(/already decided/);
  });

  it("draws the history: past PO prices first, then approved prices", async () => {
    const po = (n: string, date: string, price: number) => db.purchaseOrder.create({ data: { poNumber: n, supplierId: sup, status: "CLOSED", createdAt: d(date), lines: { create: [{ itemId: resin, qty: 1, price }] } } });
    await po("P1", "2026-07-01", 90); await po("P2", "2026-08-01", 90); await po("P3", "2026-09-01", 95); await po("P4", "2026-11-01", 999); // after the history starts: not on the line
    await decidePrice({ id: (await buy()).id, approve: true, by: admin }, db, NOW);
    expect((await buyingHistory(resin, db, NOW))[0].points.map((p) => [p.date, p.price, p.source])).toEqual([
      ["2026-07-01", 90, "po"], ["2026-09-01", 95, "po"], ["2026-10-01", 100, "approved"], ["2026-12-19", 112, "approved"],
    ]);
  });
});

describe("no way around the approval", () => {
  const fields = { code: "RM-1", name: "Resin", category: "RM_RESIN", uom: "KG", minStock: 0, reorderPoint: 0, maxStock: 0 };
  it("refuses a different price from the item form and the supplier's list", async () => {
    await expect(saveItemWithSuppliers(resin, fields, [{ supplierId: sup, price: 112 }], db)).rejects.toThrow(/admin approves/);
    await expect(syncSupplierCatalogue(sup, [{ itemId: resin, price: 112 }], db)).rejects.toThrow(/admin approves/);
    await saveItemWithSuppliers(resin, { ...fields, name: "Resin new" }, [{ supplierId: sup, price: 100 }], db); // the same price is fine
    expect(await onFile()).toBe(100);
  });
  it("refuses taking an item off and putting it back at another price, and closes its waiting request", async () => {
    const c = await buy();
    await syncSupplierCatalogue(sup, [], db);
    expect((await db.priceChange.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("WITHDRAWN");
    await expect(syncSupplierCatalogue(sup, [{ itemId: resin, price: 112 }], db)).rejects.toThrow(/last price/);
    await syncSupplierCatalogue(sup, [{ itemId: resin, price: 100 }], db);
    expect(await onFile()).toBe(100);
  });
  it("records the first price of a new item, and lets a part's first selling price be set but not changed", async () => {
    const i = await createItemWithSupplier({ ...fields, code: "RM-2" }, [{ supplierId: sup, price: 50 }], db);
    expect(await priceLog({ side: "BUY", itemId: i.id, supplierId: sup }, db)).toHaveLength(1);
    const fg = { ...fields, code: "FG-1", name: "Clip", category: "FG", uom: "NOS" };
    await expect(updateItem(part, { ...fg, unitPrice: 9 }, db)).rejects.toThrow(/admin approves/);
    await updateItem(part, fg, db); // the form no longer sends the price: it must not be wiped
    expect(await charged(cus)).toBe(4);
  });
});

describe("a customer price", () => {
  it("belongs to that customer; others stay on the standard price", async () => {
    const c = await sell();
    expect(await charged(cus)).toBe(4);
    await decidePrice({ id: c.id, approve: true, by: admin }, db, NOW);
    expect([await charged(cus), await charged(other)]).toEqual([5, 4]);
    const std = await sell({ customerId: undefined, price: 4.5 });
    await decidePrice({ id: std.id, approve: true, by: admin }, db, NOW);
    expect([await charged(cus), await charged(other)]).toEqual([5, 4.5]);
  });
  it("can't start in the past, even when approved late", async () => {
    await expect(sell({ effectiveFrom: d("2026-12-01") })).rejects.toThrow(/in the past/);
    const c = await sell(), later = new Date("2026-12-24T08:00:00Z");
    expect((await decidePrice({ id: c.id, approve: true, by: admin }, db, later)).effectiveFrom).toEqual(d("2026-12-24"));
    expect((await sellingHistory(cus, part, db, later)).points.map((p) => [p.date, p.price])).toEqual([["2026-12-19", 4], ["2026-12-24", 5]]);
  });
  it("is only for finished parts", async () => {
    await expect(sell({ itemId: resin })).rejects.toThrow(/finished parts/);
  });
});

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { askedRequests, askToBuy, materialsToOrder, orderAsked, rejectAsked, takeBackAsked, toOrderCount } from "./buy-requests";
import { planMrp } from "./mrp";
import { planMaterials } from "./planning";

// The planner asks for items and quantities; the store incharge sees them added up per item and raises the supplier orders.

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
    "BuyRequestLine", "BuyRequest", "DemandLine", "DemandImport", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "BomLine", "Bom", "StockTransaction",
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

const asha = { id: "u1", name: "Asha" }, ravi = { id: "u2", name: "Ravi" };
const ask = (qty: number, over = {}) => askToBuy({ lines: [{ itemId: ids.ins, qty, neededBy: d("2026-11-05") }], ...over }, asha, db);
const insRow = async () => (await planMrp(opts, db)).rows.find((r) => r.code === "INS")!;
const idsOf = async () => (await materialsToOrder(db))[0].requests.map((r) => r.id);

describe("asking the store to buy", () => {
  it("adds every request for an item up, with what is behind it", async () => {
    await ask(600, { fgItemId: ids.fg, parts: 300, poNumbers: ["CPO-1", "CPO-1"] });
    await askToBuy({ lines: [{ itemId: ids.ins, qty: 400, neededBy: d("2026-11-01") }] }, asha, db);
    const rows = await materialsToOrder(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "INS", asked: 1000, neededBy: d("2026-11-01"), onOrder: 0, options: [{ name: "Cheap Co", price: 3 }, { name: "Quick Co", price: 4 }] });
    expect(rows[0].requests).toMatchObject([{ qty: 600, part: "FG-CLIP", parts: 300, poNumbers: ["CPO-1"], by: "Asha" }, { qty: 400, part: null }]);
    expect(await toOrderCount(db)).toBe(1);
  });

  it("counts for the plan as asked for, so nothing is asked for twice, but not as material", async () => {
    expect(await insRow()).toMatchObject({ suggested: 2002, waiting: 0 });
    await ask(2002, { fgItemId: ids.fg, parts: 501 });
    expect(await insRow()).toMatchObject({ suggested: 0, waiting: 2002, onOrder: 0 });
    const mat = await planMaterials(db);
    expect(mat.waiting[ids.ins]).toMatchObject([{ qty: 2002, why: "asked" }]);
    expect(mat.incoming[ids.ins]).toBeUndefined();
    expect(mat.buying).toEqual({ [ids.fg]: 501 });
  });

  it("raises one approved order for all the requests, from the supplier chosen, and closes them", async () => {
    await ask(600); await ask(400);
    const [po, ...rest] = await orderAsked({ selections: [{ itemId: ids.ins, lineIds: await idsOf(), supplierId: ids.quick }] }, ravi, db);
    expect(rest).toHaveLength(0);
    expect(po).toMatchObject({ status: "APPROVED", supplierId: ids.quick, requestedBy: "Ravi" });
    expect(po.lines.map((l) => [Number(l.qty), Number(l.price)])).toEqual([[1000, 4]]);
    expect(await materialsToOrder(db)).toEqual([]);
    expect(await insRow()).toMatchObject({ waiting: 0, onOrder: 1000 });
    expect((await askedRequests(db)).flatMap((r) => r.lines)).toMatchObject([{ status: "ORDERED", by: "Ravi", po: { number: po.poNumber, accepted: false } }, { status: "ORDERED" }]);
  });

  it("leaves a request that came in after the total was read, and never orders one twice", async () => {
    await ask(600);
    const seen = await idsOf();
    await ask(50);
    await orderAsked({ selections: [{ itemId: ids.ins, lineIds: seen }] }, ravi, db);
    expect((await materialsToOrder(db))[0].asked).toBe(50);
    await expect(orderAsked({ selections: [{ itemId: ids.ins, lineIds: seen }] }, ravi, db)).rejects.toThrow(/Refresh the page/);
    expect(await db.purchaseOrder.count()).toBe(1);
  });

  it("needs a supplier with a price, and a reason for another price; nothing is saved otherwise", async () => {
    await ask(600);
    const lineIds = await idsOf();
    await expect(orderAsked({ selections: [{ itemId: ids.ins, lineIds, supplierId: ids.old }] }, ravi, db)).rejects.toThrow(/no price on file/);
    await expect(orderAsked({ selections: [{ itemId: ids.ins, lineIds, price: 2 }] }, ravi, db)).rejects.toThrow(/Say why/);
    expect(await toOrderCount(db)).toBe(1);
    expect(await db.purchaseOrder.count()).toBe(0);
  });

  it("shows the planner why a request was rejected, until it is asked for again", async () => {
    await ask(600);
    const lineIds = await idsOf();
    await expect(rejectAsked(lineIds, "no", ravi, db)).rejects.toThrow(/reason/);
    await rejectAsked(lineIds, "Two drums are outside", ravi, db);
    expect(await insRow()).toMatchObject({ waiting: 0, rejected: { reason: "Two drums are outside", by: "Ravi" } });
    await expect(takeBackAsked(lineIds, asha, db)).rejects.toThrow(/already/);
    await ask(100);
    expect((await insRow()).rejected).toBeNull();
    await takeBackAsked(await idsOf(), asha, db);
    expect(await materialsToOrder(db)).toEqual([]);
    expect((await insRow()).rejected?.reason).toBe("Two drums are outside");
  });

  it("refuses quantities and items that can't be bought", async () => {
    await expect(ask(0)).rejects.toThrow(/above 0/);
    await expect(ask(NaN)).rejects.toThrow(/above 0/);
    await expect(askToBuy({ lines: [{ itemId: ids.fg, qty: 1 }] }, asha, db)).rejects.toThrow(/can't be bought/);
    await expect(askToBuy({ lines: [] }, asha, db)).rejects.toThrow(/at least one/);
  });
});

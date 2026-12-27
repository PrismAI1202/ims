import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createGrn, createMaterialRequest, createPurchaseOrder, issueStock, recordQc, transferStock } from "./services/inventory";
import { startCount } from "./services/stockcount";
import { takeTurns } from "./take-turns";

// Two people pressing the button at the same moment: exactly one wins, stock never goes below zero, numbers never repeat.

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = takeTurns(new PrismaClient({ datasourceUrl: url }));
afterAll(() => db.$disconnect());

const PEOPLE = 6;
const together = async <T>(fn: (i: number) => Promise<T>, n = PEOPLE) => {
  const r = await Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)));
  return { ok: r.filter((x) => x.status === "fulfilled").length, errors: r.flatMap((x) => (x.status === "rejected" ? [String((x.reason as Error).name)] : [])) };
};
const oneWins = { ok: 1, errors: Array(PEOPLE - 1).fill("DomainError") }; // the others get a plain message, not a crash

let supplierId: string, itemId: string;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of [
    "IssueLine", "MaterialRequestLine", "MaterialRequest", "StockTransaction", "StockBalance", "StockCountLine", "StockCount", "QcInspection",
    "Lot", "GrnLine", "Grn", "GateEntry", "PurchaseOrderLine", "PurchaseOrder", "PriceMaster", "Item", "Supplier", "Location", "Warehouse",
  ]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  for (const [code, type] of [["STG", "STAGING"], ["A-01", "STORAGE"], ["A-02", "STORAGE"]] as const) {
    await db.location.create({ data: { code, rack: "A", shelf: "01", bin: "01", type, warehouseId: wh.id } });
  }
  supplierId = (await db.supplier.create({ data: { code: "S1", name: "Sup", leadTimeDays: 5 } })).id;
  itemId = (await db.item.create({ data: { code: "RM1", name: "PP", category: "RM_RESIN" } })).id;
  await db.priceMaster.create({ data: { itemId, supplierId, price: 10 } });
});

const order = () => createPurchaseOrder({ supplierId, segment: "NON_AUTOMOTIVE", lines: [{ itemId, qty: 100, price: 10 }] }, db);
async function receive() {
  const po = await order();
  const grn = await createGrn({ poId: po.id, vehicleNumber: "MH12AB1234", invoiceNumber: "INV-1", lines: [{ poLineId: po.lines[0].id, qty: 100, supplierLotNo: "H1" }] }, db);
  return db.lot.findFirstOrThrow({ where: { grnLine: { grnId: grn.id } } });
}
async function inBin() {
  const lot = await receive();
  return recordQc({ lotId: lot.id, decision: "APPROVED", putawayLocationCode: "A-01" }, db);
}
async function stockIsRight(total: number) {
  const balances = await db.stockBalance.findMany();
  expect(balances.every((b) => Number(b.qty) >= 0)).toBe(true);
  expect(balances.reduce((a, b) => a + Number(b.qty), 0)).toBe(total);
  const ledger = await db.stockTransaction.aggregate({ _sum: { qty: true } });
  expect(Number(ledger._sum.qty)).toBe(total); // the history adds up to what is on the shelf
}

describe("two people at once", () => {
  it("moves a lot once", async () => {
    const lot = await inBin();
    expect(await together(() => transferStock({ lotNumber: lot.lotNumber, fromCode: "A-01", toCode: "A-02", qty: 100 }, db))).toEqual(oneWins);
    await stockIsRight(100);
  });

  it("issues the same stock once", async () => {
    const lot = await inBin();
    for (let i = 0; i < PEOPLE; i++) await createMaterialRequest({ lines: [{ itemId, qty: 100 }] }, db);
    const lines = await db.materialRequestLine.findMany();
    expect(await together((i) => issueStock({ requestLineId: lines[i].id, lotNumber: lot.lotNumber, locationCode: "A-01", qty: 100 }, db))).toEqual(oneWins);
    await stockIsRight(0);
  });

  it("records one QC decision for a lot", async () => {
    const lot = await receive();
    expect(await together(() => recordQc({ lotId: lot.id, decision: "APPROVED", putawayLocationCode: "A-01" }, db))).toEqual(oneWins);
    expect(await db.qcInspection.count()).toBe(1);
    await stockIsRight(100);
  });

  it("opens one count for a bin", async () => {
    await inBin();
    expect(await together(() => startCount({ locationCode: "A-01" }, db))).toEqual(oneWins);
  });

  it("gives every purchase order and request its own number, and refuses nobody", async () => {
    expect(await together(order)).toEqual({ ok: PEOPLE, errors: [] });
    expect(await together(() => createMaterialRequest({ lines: [{ itemId, qty: 1 }] }, db))).toEqual({ ok: PEOPLE, errors: [] });
  });
});

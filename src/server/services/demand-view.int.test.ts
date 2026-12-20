import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { demandFilter, demandLines, timelineTree } from "./demand-view";
import { poParts, poTracker, summaryOf } from "./po-tracker";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

const NOW = new Date("2026-12-19T08:00:00Z"), TODAY = "2026-12-19";
let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["DemandLine", "CustomerPo", "DemandImport", "StockBalance", "Lot", "PlanSlot", "Customer", "Item"]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const item = async (code: string) => (await db.item.create({ data: { code, name: `Part ${code}`, category: "FG", uom: "NOS" } })).id;
  const customer = async (code: string) => (await db.customer.create({ data: { code, name: `Customer ${code}`, segment: "AUTOMOTIVE", labelFormat: "OEM" } })).id;
  ids = { p1: await item("P-1"), p2: await item("P-2"), a: await customer("A"), b: await customer("B") };
  ids.po = (await db.customerPo.create({ data: { customerId: ids.a, poNumber: "PO-A-1", poDate: new Date("2026-12-01"), closeDate: new Date("2026-12-01"), status: "CONFIRMED" } })).id;
  const line = (customerId: string, fgItemId: string, due: string, qty: number, shippedQty: number, over: object = {}) => ({ customerId, fgItemId, dueDate: new Date(due), qty, shippedQty, type: "FIRM" as const, ...over });
  await db.demandLine.createMany({
    data: [
      ...Array.from({ length: 1100 }, () => line(ids.b, ids.p1, "2026-06-01", 10, 10, { customerRef: "OLD" })), // long finished: more than the old 1,000-line limit
      line(ids.a, ids.p1, "2026-07-10", 100, 60, { customerPoId: ids.po }), // late for months, part shipped
      line(ids.a, ids.p1, "2026-12-26", 200, 0, { customerPoId: ids.po }),
      line(ids.a, ids.p2, "2026-12-10", 50, 50, { customerPoId: ids.po }),
      line(ids.a, ids.p2, "2027-01-05", 70, 0, { customerPoId: ids.po, type: "FORECAST" }),
      line(ids.b, ids.p1, "2026-12-22", 30, 0, { customerRef: "B77/W1" }),
      line(ids.b, ids.p1, "2026-12-29", 40, 0, { customerRef: "B77/W2" }),
    ],
  });
});

describe("the demand timeline", () => {
  it("shows everything still to send, however much finished work is older", async () => {
    const tree = timelineTree(await demandLines(demandFilter({}), db, NOW), TODAY);
    expect(tree.map((c) => [c.name, c.left, c.pos.map((p) => [p.poNumber, p.parts, p.left])])).toEqual([
      ["Customer A", 240, [["PO-A-1", 2, 240]]],
      ["Customer B", 70, [["B77", 1, 70]]], // two weekly numbers are one PO
    ]);
    expect(tree[0].chips.map((c) => [c.due, c.standing, c.left, c.sent, c.forecast])).toEqual([
      ["2026-07-10", "overdue", 40, 60, 0], ["2026-12-26", "open", 200, 0, 0], ["2027-01-05", "forecast", 0, 0, 70],
    ]);
  });
  it("keeps shipped orders for 90 days, and filters by status, type and search", async () => {
    const get = async (p: object) => (await demandLines(demandFilter(p), db, NOW)).map((l) => `${l.part} ${l.due}`);
    expect(await get({ status: "shipped" })).toEqual(["P-2 2026-12-10"]);
    expect(await get({ status: "overdue" })).toEqual(["P-1 2026-07-10"]);
    expect(await get({ type: "FORECAST" })).toEqual(["P-2 2027-01-05"]);
    expect(await get({ q: "b77" })).toEqual(["P-1 2026-12-22", "P-1 2026-12-29"]);
  });
  it("loads one PO's lines by its key, with or without a PO record", async () => {
    const all = await demandLines(demandFilter({}), db, NOW);
    for (const key of new Set(all.map((l) => l.poKey))) {
      expect(await demandLines(demandFilter({}), db, NOW, key)).toEqual(all.filter((l) => l.poKey === key));
    }
  });
});

describe("an opened customer PO", () => {
  it("adds up to the figures on its row", async () => {
    const { rows } = await poTracker({ filter: "open" }, db, NOW);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(await poParts(r.key, db, NOW)).toEqual(r.parts);
    expect(summaryOf(rows.find((r) => r.poNumber === "PO-A-1")!)).toMatchObject({ parts: 2, partsLeft: 1, left: 240, delivered: 110, nextDue: "2026-07-10", forecast: 70 });
  });
  it("is nothing for a PO that isn't there", async () => expect(await poParts("nope", db, NOW)).toBeNull());
});

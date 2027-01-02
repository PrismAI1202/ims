import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createPurchaseOrder } from "./inventory";
import { cancelPurchaseOrder } from "./purchase";
import { reopenQc } from "./qc-edit";
import { addLot, arrivals, cancelArrival, checkAtDock, dockToCheck, dockToReceive, dropLine, markReturnSent, receiveDelivery, recordArrival, returnNotes, updateArrival, type DockCheck } from "./receiving";

// Receive goods: a truck arrives, QA checks it at the dock, and the GRN takes in only what passed.

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());
let ids: Record<string, string>;
let po: Awaited<ReturnType<typeof createPurchaseOrder>>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  const tables = (await db.$queryRawUnsafe<{ tablename: string }[]>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((t) => t.tablename).filter((t) => !["_prisma_migrations", "AccessRole"].includes(t));
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  await db.location.create({ data: { code: "STG", rack: "STG", shelf: "01", bin: "01", type: "STAGING", warehouseId: wh.id } });
  const mk = async (code: string, category: string, uom: string) => (await db.item.create({ data: { code, name: code, category: category as never, uom } })).id;
  const supplier = (await db.supplier.create({ data: { code: "S1", name: "Polymers Ltd" } })).id;
  ids = { supplier, pp: await mk("RM-PP", "RM_RESIN", "KG"), clip: await mk("BOP-CLIP", "BOP", "NOS") };
  for (const itemId of [ids.pp, ids.clip]) await db.priceMaster.create({ data: { itemId, supplierId: supplier, price: 10 } });
  po = await order();
});
const order = (segment: "AUTOMOTIVE" | "NON_AUTOMOTIVE" = "NON_AUTOMOTIVE") => createPurchaseOrder({ supplierId: ids.supplier, segment, lines: [{ itemId: ids.pp, qty: 100 }, { itemId: ids.clip, qty: 500 }] }, db);
const lineOf = (code: string, p = po) => p.lines.find((l) => l.itemId === (code === "pp" ? ids.pp : ids.clip))!.id;
/** A truck with the items named, and the delivery's line for each. */
async function truck(codes: ("pp" | "clip")[] = ["pp", "clip"], invoiceNumber = "INV-1", p = po) {
  const gate = await recordArrival({ poId: p.id, vehicleNumber: "mh12ab1234", invoiceNumber, lines: codes.map((c) => ({ poLineId: lineOf(c, p) })) }, db);
  const lines = await db.gateLine.findMany({ where: { gateEntryId: gate.id }, orderBy: { seq: "asc" } });
  return { gate, line: Object.fromEntries(codes.map((c, i) => [c, lines[i].id])) as Record<"pp" | "clip", string> };
}
const check = (gateLineId: string, countedQty: number, over: Partial<DockCheck> = {}) =>
  checkAtDock({ gateLineId, countedQty, supplierLotNo: "H-1", decision: "APPROVED", checks: [{ key: "dry", label: "Dry", ok: true }], ...over }, db);
const poNow = async (id = po.id) => db.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { lines: true } });
const received = async (code: "pp" | "clip") => Number((await poNow()).lines.find((l) => l.id === lineOf(code))!.receivedQty);

describe("receiving a delivery", () => {
  it("adds nothing to stock before the GRN, then only what QA accepted", async () => {
    const { gate, line } = await truck();
    expect(gate).toMatchObject({ status: "OPEN", vehicleNumber: "MH12AB1234" });
    expect([await dockToCheck(db), await dockToReceive(db), await db.lot.count()]).toEqual([2, 0, 0]);
    await expect(receiveDelivery({ gateId: gate.id }, db)).rejects.toThrow(/still has 2 items to check/);
    expect(await check(line.pp, 100, { failedQty: 25, remarks: "One bag wet", packs: 4 })).toMatchObject({ accepted: 75, rejected: 25, left: 1, next: line.clip });
    await check(line.clip, 500, { supplierLotNo: "C-9" });
    expect([await dockToCheck(db), await dockToReceive(db), await db.lot.count(), await received("pp")]).toEqual([0, 1, 0, 0]);
    expect((await arrivals(db))[0]).toMatchObject({ state: "grn", checked: 2, total: 2 });

    const r = await receiveDelivery({ gateId: gate.id }, db);
    expect(r).toMatchObject({ lots: [expect.any(String), expect.any(String)], returns: [{ debitNoteNumber: expect.any(String) }] });
    expect([await received("pp"), await received("clip"), (await poNow()).status]).toEqual([75, 500, "PARTIAL"]);
    const pp = await db.lot.findFirstOrThrow({ where: { itemId: ids.pp, qcStatus: "APPROVED" }, include: { balances: true, txns: true, packs: true } });
    expect([Number(pp.receivedQty), pp.balances.map((b) => Number(b.qty)), pp.txns.map((t) => Number(t.qty))]).toEqual([75, [75], [75]]);
    expect(pp.packs).toMatchObject([{ qcStatus: "REJECTED" }]);
    expect(await db.stockBalance.count({ where: { lotId: pp.packs[0].id } })).toBe(0); // what failed never came into stock
    expect(await db.qcInspection.findMany({ where: { reportNumber: { not: null } }, orderBy: { passQty: "asc" } })).toMatchObject([{ lotId: pp.id, stage: "IQC", decision: "APPROVED" }, { stage: "IQC", decision: "APPROVED" }]);
    expect(await returnNotes(db)).toMatchObject([{ qty: 25, reason: "One bag wet", sentAt: expect.any(Date) }]);
    await expect(receiveDelivery({ gateId: gate.id }, db)).rejects.toThrow(/finished/);
    expect((await arrivals(db)).map((a) => [a.poNumber, a.part, a.items[0].qty])).toEqual([[po.poNumber, true, 25]]); // the PO still waits for the rejected 25
  });

  it("raises no GRN when all of it is rejected, and keeps what is held until it leaves", async () => {
    const { gate, line } = await truck(["pp"]);
    await expect(check(line.pp, 100, { decision: "REJECTED" })).rejects.toThrow(/Say why/);
    await check(line.pp, 100, { decision: "REJECTED", remarks: "Wrong grade" });
    const r = await receiveDelivery({ gateId: gate.id, holdLines: [line.pp] }, db);
    expect([r.grnNumber, r.lots, r.returns.length, (await poNow()).status, await received("pp")]).toEqual([null, [], 1, "APPROVED", 0]);
    expect(await db.stockTransaction.count()).toBe(0);
    const [note] = await returnNotes(db);
    expect(note).toMatchObject({ qty: 100, sentAt: null });
    await markReturnSent(note.id, undefined, db);
    await expect(markReturnSent(note.id, undefined, db)).rejects.toThrow(/already left/);
    const report = await db.qcInspection.findFirstOrThrow({ where: { reportNumber: { not: null } } });
    await expect(reopenQc({ stage: "IQC", id: report.id, press: false }, db)).rejects.toThrow(/dock/);
  });

  it("asks why more came than was ordered, and can close the order short", async () => {
    const a = await truck(["pp"]);
    await check(a.line.pp, 120);
    await expect(receiveDelivery({ gateId: a.gate.id }, db)).rejects.toThrow();
    expect((await db.gateEntry.findUniqueOrThrow({ where: { id: a.gate.id } })).status).toBe("OPEN");
    await receiveDelivery({ gateId: a.gate.id, overReason: "Full pallet" }, db);
    expect(await received("pp")).toBe(120);
    const b = await truck(["clip"], "INV-2");
    await check(b.line.clip, 400);
    await receiveDelivery({ gateId: b.gate.id, closeShort: true }, db);
    expect((await poNow()).status).toBe("CLOSED");
  });

  it("checks a second lot of an item on its own", async () => {
    const { gate, line } = await truck(["pp"]), other = await addLot(line.pp, db);
    expect((await arrivals(db))[0].items).toMatchObject([{ code: "RM-PP", qty: 100 }]); // one row, still the PO's 100
    await check(line.pp, 60);
    await check(other.id, 40, { supplierLotNo: "H-2", decision: "DEVIATED", remarks: "Shade slightly light" });
    await receiveDelivery({ gateId: gate.id }, db);
    expect((await db.lot.findMany({ orderBy: { supplierLotNo: "asc" } })).map((l) => [l.supplierLotNo, l.qcStatus, Number(l.receivedQty)])).toEqual([["H-1", "APPROVED", 60], ["H-2", "DEVIATED", 40]]);
    expect(await received("pp")).toBe(100);
  });
});

describe("what is refused", () => {
  it("needs the COA to accept goods for automotive, not to reject them", async () => {
    const auto = await order("AUTOMOTIVE"), { gate, line } = await truck(["pp"], "INV-A", auto);
    await expect(check(line.pp, 100)).rejects.toThrow(/COA/);
    await check(line.pp, 100, { decision: "REJECTED", remarks: "No COA" });
    await updateArrival(gate.id, { vehicleNumber: "MH1", invoiceNumber: "INV-A", coaUrl: "COA-1" }, db);
    await check(line.pp, 100);
    await receiveDelivery({ gateId: gate.id }, db);
    expect((await db.grn.findFirstOrThrow()).coaUrl).toBe("COA-1");
  });
  it("keeps the same invoice from coming in twice, and the PO from changing under a truck at the dock", async () => {
    const { gate, line } = await truck();
    await expect(truck(["pp"], "inv-1")).rejects.toThrow(/already at the dock/);
    await expect(cancelPurchaseOrder(po.id, db)).rejects.toThrow(/dock/);
    await dropLine(line.clip, db);
    await expect(dropLine(line.pp, db)).rejects.toThrow(/Cancel the delivery/);
    await expect(cancelArrival(gate.id, "", undefined, db)).rejects.toThrow(/Say why/);
    await cancelArrival(gate.id, "Wrong plant", undefined, db);
    await expect(check(line.pp, 10)).rejects.toThrow(/no longer on the delivery/);
    await cancelPurchaseOrder(po.id, db);
  });
});

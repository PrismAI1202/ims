import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DAY, plantDay } from "@/lib/plant-time";
import { addProof, closeShort, needsPod, podPos, removeProof, reopenShort, poChanges } from "./pod";
import { poTracker } from "./po-tracker";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

const today = plantDay(Date.now()), file = () => `file:${randomUUID()}.pdf`;
let ids: { customer: string; fg: string; lot: string; bin: string; po: string; w1: string; w2: string };

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["ProofOfDelivery", "PoShortClose", "FgBox", "DispatchLine", "Dispatch", "StockTransaction", "StockBalance", "Lot", "PlanSlot", "DemandLine", "CustomerPo", "Customer", "Location", "Warehouse", "Item"]) await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } }), bin = await db.location.create({ data: { code: "F1-01-01", rack: "F1", shelf: "01", bin: "01", type: "STORAGE", warehouseId: wh.id } });
  const customer = await db.customer.create({ data: { code: "C1", name: "Cust", segment: "AUTOMOTIVE" } }), fg = await db.item.create({ data: { code: "FG-1", name: "Clip", category: "FG" } });
  const lot = await db.lot.create({ data: { lotNumber: "LOT-1", supplierLotNo: "B1", itemId: fg.id, receivedQty: 1000, qcStatus: "APPROVED" } });
  const po = await db.customerPo.create({ data: { customerId: customer.id, poNumber: "PO-7", poDate: new Date(), closeDate: new Date(Date.now() + 9 * DAY), status: "CONFIRMED" } });
  const line = (o: object = {}) => db.demandLine.create({ data: { customerId: customer.id, fgItemId: fg.id, dueDate: new Date(), qty: 100, type: "FIRM", customerRef: "PO-7", customerPoId: po.id, ...o } });
  const [w1, w2] = [await line(), await line({ dueDate: new Date(Date.now() + 7 * DAY) })];
  await line({ type: "FORECAST", dueDate: new Date(Date.now() + 40 * DAY) });
  ids = { customer: customer.id, fg: fg.id, lot: lot.id, bin: bin.id, po: po.id, w1: w1.id, w2: w2.id };
});

let boxes = 0;
/** A load that left, with one box for each order line. */
async function send(dcNumber: string, lines: string[], daysAgo = 0) {
  const d = await db.dispatch.create({ data: { dcNumber, customerId: ids.customer, status: "DISPATCHED", dispatchedAt: new Date(Date.now() - daysAgo * DAY) } });
  for (const id of lines) {
    await db.fgBox.create({ data: { boxCode: `BOX-${++boxes}`, lotId: ids.lot, customerId: ids.customer, locationId: ids.bin, qty: 100, producedDate: new Date(), status: "DISPATCHED", dispatchId: d.id, demandLineId: id } });
    await db.demandLine.update({ where: { id }, data: { shippedQty: 100 } });
  }
  return d.id;
}
const status = async () => (await poTracker({ filter: "all" }, db)).rows.find((r) => r.key === ids.po)?.status;

describe("closing a customer PO with its proof of delivery", () => {
  it("closes when all is sent and every delivery is proved, and opens again without its proof", async () => {
    const a = await send("DC-1", [ids.w1]);
    const first = await addProof({ poKey: ids.po, dispatchIds: [a], number: "R-1", receivedOn: today, fileRef: file() }, db);
    expect(first.state).toBe("sending");
    const b = await send("DC-2", [ids.w2]);
    expect(await status()).toBe("delivered"); // all sent, waiting for the second proof
    expect((await podPos(db)).filter(needsPod).map((p) => p.deliveries.filter((d) => !d.proved).map((d) => d.dcNumber))).toEqual([["DC-2"]]);
    expect((await addProof({ poKey: ids.po, dispatchIds: [b], receivedOn: today, fileRef: file() }, db)).state).toBe("closed");
    expect(await status()).toBe("closed");
    const { counts } = await poTracker({ filter: "open" }, db);
    expect(counts).toMatchObject({ open: 0, delivered: 0, closed: 1 });

    const [po] = await podPos(db, [ids.po]);
    await removeProof(po.proofs[1].id, undefined, db);
    expect(await status()).toBe("delivered");
    await expect(removeProof(po.proofs[1].id, undefined, db)).rejects.toThrow(/already removed/);
  });

  it("one paper can prove several deliveries, and a load with two POs is proved for both", async () => {
    const other = await db.demandLine.create({ data: { customerId: ids.customer, fgItemId: ids.fg, dueDate: new Date(), qty: 100, type: "FIRM", customerRef: "OLD-1/W1" } });
    const a = await send("DC-1", [ids.w1, other.id]), b = await send("DC-2", [ids.w2]);
    await addProof({ poKey: ids.po, dispatchIds: [a, b], receivedOn: today, fileRef: file() }, db);
    expect((await podPos(db)).map((p) => [p.poNumber, p.state]).sort()).toEqual([["OLD-1", "closed"], ["PO-7", "closed"]]);
  });

  it("takes one proof for goods sent before dispatches were recorded", async () => {
    await db.demandLine.updateMany({ where: { type: "FIRM" }, data: { shippedQty: 100 } });
    expect((await podPos(db))[0].state).toBe("waiting");
    expect((await addProof({ poKey: ids.po, dispatchIds: [], receivedOn: today, fileRef: file() }, db)).state).toBe("closed");
  });

  it("closes short with a note: the rest is no longer ordered, and can be put back", async () => {
    await expect(closeShort({ poKey: ids.po, note: "Customer said no" }, db)).rejects.toThrow(/Nothing has been sent/);
    const a = await send("DC-1", [ids.w1]);
    const box = await db.fgBox.create({ data: { boxCode: "BOX-S", lotId: ids.lot, customerId: ids.customer, locationId: ids.bin, qty: 50, producedDate: new Date(), demandLineId: ids.w2 } });
    await expect(closeShort({ poKey: ids.po, note: " " }, db)).rejects.toThrow(/Write a note/);
    const { po } = await closeShort({ poKey: ids.po, note: "Customer accepted 100" }, db);
    expect(po).toMatchObject({ state: "waiting", qty: 100, sent: 100, short: { note: "Customer accepted 100", parts: 100, lines: [{ code: "FG-1", qty: 100 }] } });
    expect((await db.fgBox.findUniqueOrThrow({ where: { id: box.id } })).demandLineId).toBeNull(); // for stock now
    expect((await poTracker({ filter: "all", key: ids.po }, db)).rows[0]).toMatchObject({ status: "delivered", qty: 100, notPlanned: 0, forecast: 100 });
    expect((await addProof({ poKey: ids.po, dispatchIds: [a], receivedOn: today, fileRef: file() }, db)).state).toBe("closed");
    await expect(closeShort({ poKey: ids.po, note: "again" }, db)).rejects.toThrow(/already sent/);
    await reopenShort(ids.po, undefined, db);
    expect((await podPos(db, [ids.po]))[0]).toMatchObject({ state: "sending", qty: 200, sent: 100, short: null });
    await expect(reopenShort(ids.po, undefined, db)).rejects.toThrow(/already open/);
    // Both stay on record, each with the order as it was after it.
    const seen = await poChanges(ids.po, db);
    expect(seen.map((c) => [c.what, c.note, c.lines[0].before?.qty, c.lines[0].after?.qty])).toEqual([["reopened", null, 100, 200], ["closed", "Customer accepted 100", 200, 100]]);
  });

  it("won't close short while a load for it is on the dock", async () => {
    await send("DC-1", [ids.w1]);
    const d = await db.dispatch.create({ data: { dcNumber: "DC-9", customerId: ids.customer } });
    await db.fgBox.create({ data: { boxCode: "BOX-L", lotId: ids.lot, customerId: ids.customer, locationId: ids.bin, qty: 50, producedDate: new Date(), demandLineId: ids.w2, dispatchId: d.id } });
    await expect(closeShort({ poKey: ids.po, note: "Customer said no" }, db)).rejects.toThrow(/DC-9 is being loaded/);
  });

  it("opens again when more is ordered on it", async () => {
    const a = await send("DC-1", [ids.w1, ids.w2]);
    await addProof({ poKey: ids.po, dispatchIds: [a], receivedOn: today, fileRef: file() }, db);
    expect(await status()).toBe("closed");
    await db.demandLine.update({ where: { id: ids.w2 }, data: { qty: 150 } });
    expect(["closed", "delivered"]).not.toContain(await status());
  });

  it("refuses a proof with no file, no delivery, another PO's delivery, or a wrong day", async () => {
    const base = { poKey: ids.po, receivedOn: today, fileRef: file() };
    await expect(addProof({ ...base, dispatchIds: [] }, db)).rejects.toThrow(/Nothing has been sent/);
    const a = await send("DC-1", [ids.w1], 2);
    await expect(addProof({ ...base, dispatchIds: [] }, db)).rejects.toThrow(/Tick the deliveries/);
    await expect(addProof({ ...base, dispatchIds: ["nope"] }, db)).rejects.toThrow(/not on this PO/);
    await expect(addProof({ ...base, dispatchIds: [a], fileRef: undefined }, db)).rejects.toThrow(/photo or a PDF/);
    await expect(addProof({ ...base, dispatchIds: [a], receivedOn: plantDay(Date.now() + 2 * DAY) }, db)).rejects.toThrow(/future/);
    await expect(addProof({ ...base, dispatchIds: [a], receivedOn: plantDay(Date.now() - 5 * DAY) }, db)).rejects.toThrow(/before then/);
    expect(await db.proofOfDelivery.count()).toBe(0);
  });
});

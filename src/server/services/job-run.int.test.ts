import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DAY, HOUR } from "@/lib/plant-time";
import { closeJob, editJob, giveMoreTime, jobChanges, jobFeed, jobOutcomes, markSeen, productionPlan, reopenJob, startJob, undoBooking, undoStart, unseenChanges } from "./job-run";
import { askForJob, jobMaterials, loadPlan } from "./job-materials";
import { planJobs } from "./planning";
import { bookProduction } from "./production";
import { setRule } from "./settings";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;
const NOW = () => Date.now();

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["PlanChange", "BookingConsumption", "ProductionBooking", "BomLine", "Bom", "IssueLine", "MaterialRequestLine", "MaterialRequest", "StockTransaction", "StockBalance", "Lot", "PlanSlot", "DemandLine", "Customer", "Mould", "Machine", "Location", "Warehouse", "Item"]) {
    await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  }
  await setRule("requireFirstQc", false, db); // these tests are about the plan, not about QA
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  await db.location.create({ data: { code: "A-01-01", rack: "A", shelf: "01", bin: "01", type: "STORAGE", warehouseId: wh.id } });
  const [m1, m2, small] = await Promise.all([["M-1", 200], ["M-2", 200], ["M-3", 50]].map(([code, tonnage]) => db.machine.create({ data: { code: String(code), name: String(code), tonnage: Number(tonnage) } })));
  const mould = await db.mould.create({ data: { code: "MLD-1", name: "Clip", cavities: 4, idealCycleSec: 20, minTonnage: 100 } });
  const other = await db.mould.create({ data: { code: "MLD-2", name: "Cap", cavities: 4, idealCycleSec: 20 } });
  const item = (code: string, category: string) => db.item.create({ data: { code, name: code, category: category as never } });
  const [fg, fg2, pp] = [await item("FG-1", "FG"), await item("FG-2", "FG"), await item("RM-PP", "RM_RESIN")];
  const bom = await db.bom.create({ data: { fgItemId: fg.id, mouldId: mould.id, partWeightG: 10, lines: { create: [{ itemId: pp.id, kind: "RESIN", pct: 100 }] } } });
  await db.bom.create({ data: { fgItemId: fg2.id, mouldId: other.id, partWeightG: 10, lines: { create: [{ itemId: pp.id, kind: "RESIN", pct: 100 }] } } });
  const cust = await db.customer.create({ data: { code: "C1", name: "Cust", segment: "AUTOMOTIVE" } });
  const line = await db.demandLine.create({ data: { customerId: cust.id, fgItemId: fg.id, dueDate: new Date(NOW() + 10 * DAY), qty: 5000, type: "FIRM", customerRef: "PO-7" } });
  ids = { m1: m1.id, m2: m2.id, small: small.id, mould: mould.id, other: other.id, fg: fg.id, fg2: fg2.id, pp: pp.id, bom: bom.id, line: line.id };
});

/** A job on the plan, from and to in hours from now. */
const job = async (from: number, to: number, o: Record<string, unknown> = {}) =>
  (await db.planSlot.create({ data: { machineId: ids.m1, startAt: new Date(NOW() + from * HOUR), endAt: new Date(NOW() + to * HOUR), qty: 5000, kind: "JOB", mouldId: ids.mould, fgItemId: ids.fg, demandLineId: ids.line, ...o } })).id;
const behind = (from: number, to: number) => job(from, to, { fgItemId: ids.fg2, mouldId: ids.other, demandLineId: null, qty: 1000 });
const bookOnly = (planSlotId: string, goodParts: number) =>
  bookProduction({ bomId: ids.bom, machineId: ids.m1, shift: "A", shots: Math.ceil(goodParts / 4), goodParts, rejectParts: 0, planSlotId }, db);
/** Books parts on a job the store has given material for, giving it first when the test hasn't. */
const book = async (planSlotId: string, goodParts: number) => {
  if (!(await db.materialRequest.count({ where: { planSlotId } }))) await give(planSlotId);
  return bookOnly(planSlotId, goodParts);
};
const slot = (id: string) => db.planSlot.findUniqueOrThrow({ where: { id } });
/** The store gives material for the job. */
let slips = 0;
const give = async (planSlotId: string, issuedQty = 25) => { await db.materialRequest.create({ data: { requestNumber: `MR-T-${++slips}`, planSlotId, parts: 5000, jobQty: 5000, status: issuedQty ? "PARTIAL" : "OPEN", lines: { create: [{ itemId: ids.pp, qty: 60, issuedQty, stage: "MOULDING" }] } } }); };
const hours = (d: Date) => (d.getTime() - NOW()) / HOUR;
const line = async (id: string) => (await productionPlan("week", db)).jobs.find((j) => j.id === id)!;

describe("starting a job", () => {
  it("runs only after Start, and the planner isn't told about one that starts late", async () => {
    const id = await job(-1, 5);
    expect(await line(id)).toMatchObject({ status: "notStarted", startedAt: null });
    await give(id);
    expect(await startJob(id, undefined, db)).toBeNull();
    const l = await line(id);
    expect(l.status).toBe("running");
    expect(l.startedAt! - NOW()).toBeGreaterThan(-60_000);
    expect(hours((await slot(id)).startAt)).toBeCloseTo(-1, 1); // the plan keeps its time
    await expect(startJob(id, undefined, db)).rejects.toThrow(/already started/);
    await undoStart(id, db);
    expect((await line(id)).status).toBe("notStarted");
    await book(id, 100); // nobody pressed Start: the booking shows it ran
    expect(await line(id)).toMatchObject({ status: "running", startedAt: null });
    await expect(startJob(id, undefined, db)).rejects.toThrow(/already booked/);
    await expect(undoStart(id, db)).rejects.toThrow(/isn't started/);
  });

  it("moves a job that starts early up to now, and tells the planner", async () => {
    const id = await job(4, 10);
    await give(id);
    expect((await startJob(id, undefined, db))!.what).toMatch(/^Started early, was planned for/);
    expect(hours((await slot(id)).startAt)).toBeCloseTo(0, 1);
    expect((await line(id)).status).toBe("running");
    expect(await unseenChanges(db)).toHaveLength(1);
    expect((await book(id, 50)).jobDone).toBe(false);
  });

  it("won't start a second job on a machine that is running one", async () => {
    const on = await job(-2, 3), next = await behind(3, 6);
    await give(on); await give(next);
    await startJob(on, undefined, db);
    await expect(startJob(next, undefined, db)).rejects.toThrow(/still running on M-1/);
    await closeJob(on, { result: "NOT_DONE", reason: "Mould problem" }, db);
    await startJob(next, undefined, db);
    expect((await line(next)).status).toBe("running");
  });

  it("waits for the store to give its material; a part of it is enough", async () => {
    const id = await job(-1, 5);
    await expect(startJob(id, undefined, db)).rejects.toThrow(/hasn't given RM-PP/);
    await give(id, 0); // asked for, not given
    await expect(startJob(id, undefined, db)).rejects.toThrow(/hasn't given RM-PP/);
    expect((await line(id)).material).toMatchObject([{ code: "RM-PP", given: 0 }]);
    await give(id, 25);
    expect((await line(id)).material).toMatchObject([{ code: "RM-PP", given: 25 }]);
    await startJob(id, undefined, db);
    expect((await line(id)).status).toBe("running");
  });

  it("keeps a job nobody started as not started after its time: its material can be asked for, and Start runs it from now", async () => {
    const id = await job(-5, -1), next = await behind(-1, 2), past = async () => (await productionPlan("past", db)).jobs.find((j) => j.id === id)!;
    expect(await past()).toMatchObject({ status: "notStarted" });
    const row = (await jobMaterials(await loadPlan(db), db)).jobs.find((j) => j.id === id)!;
    expect(row).toMatchObject({ missed: true, running: false, state: "ask", parts: 5000, po: "PO-7" });
    const mr = await askForJob({ planSlotId: id, seen: { requests: 0, jobQty: 5000 }, lines: row.lines.map((l) => ({ itemId: l.line.itemId, qty: l.ask })) }, db);
    expect(mr).toMatchObject({ planSlotId: id, parts: 5000, poNumbers: ["PO-7"], reason: null });
    await expect(startJob(id, undefined, db)).rejects.toThrow(/hasn't given RM-PP/);
    await db.materialRequestLine.updateMany({ where: { requestId: mr.id }, data: { issuedQty: 25 } });
    expect((await startJob(id, undefined, db))!.what).toMatch(/^Started late, was planned for .*1 later job moved$/);
    const s = await slot(id);
    expect(hours(s.startAt)).toBeCloseTo(0, 1);
    expect(hours(s.endAt)).toBeCloseTo(4, 1);
    expect(hours((await slot(next)).startAt)).toBeCloseTo(4, 1);
    expect((await line(id)).status).toBe("running");
  });

  it("asks for an answer only when a job that ran is over", async () => {
    const id = await job(-5, -1);
    await book(id, 100);
    expect((await productionPlan("past", db)).jobs.find((j) => j.id === id)).toMatchObject({ status: "over" });
  });

  it("has yet to start again after it moves to another machine", async () => {
    const id = await job(-1, 5);
    await give(id);
    await startJob(id, undefined, db);
    await editJob({ id, machineId: ids.m2, start: null, qty: 5000, reason: "Machine down" }, db);
    expect((await slot(id)).startedAt).toBeNull();
  });
});

describe("booking against a job", () => {
  it("waits for the store to give the job's material, like Start does", async () => {
    const id = await job(-5, 1);
    await expect(bookOnly(id, 100)).rejects.toThrow(/hasn't given RM-PP for this job yet. Production can be booked once/);
    await give(id, 0); // asked for, not given
    await expect(bookOnly(id, 100)).rejects.toThrow(/hasn't given RM-PP/);
    expect(await db.productionBooking.count({ where: { planSlotId: id } })).toBe(0);
    await give(id, 25);
    expect((await bookOnly(id, 100)).jobDone).toBe(false);
  });

  it("adds up the parts, and marks the job done when they are all made", async () => {
    const id = await job(-3, 5);
    expect((await book(id, 2000)).jobDone).toBe(false);
    expect(await line(id)).toMatchObject({ made: 2000, qty: 5000, status: "running", po: "PO-7", machine: "M-1" });
    expect((await book(id, 3000)).jobDone).toBe(true);
    expect(await line(id)).toMatchObject({ made: 5000, status: "done" });
    expect(hours((await slot(id)).endAt)).toBeCloseTo(0, 1);
    expect(await unseenChanges(db)).toHaveLength(0); // all as planned: nothing to tell
    await expect(book(id, 10)).rejects.toThrow(/already marked done/);
  });

  it("wants a reason to finish short, and gives the missing parts back to the planner", async () => {
    const id = await job(-3, 5);
    const r = await book(id, 2000);
    await expect(closeJob(id, { result: "DONE" }, db)).rejects.toThrow(/Say why/);
    expect(await closeJob(id, { result: "DONE", reason: "Resin ran out" }, db)).toEqual({ machine: "M-1", part: "FG-1", what: "Finished early: 2,000 of 5,000 made" });
    expect((await planJobs(db)).jobs.map((j) => j.qty)).toEqual([3000]);
    expect((await db.lot.findUniqueOrThrow({ where: { id: r.fgLotId! } })).demandLineId).toBe(ids.line);
  });

  it("refuses a job that hasn't started or is for something else", async () => {
    await expect(book(await job(2, 5), 100)).rejects.toThrow(/press Start first/);
    await expect(book(await behind(-2, 5), 100)).rejects.toThrow(/planner changed this job/);
  });
});

describe("taking back a booking", () => {
  it("takes back a double entry: its parts leave the stock, and the job opens again once it is short", async () => {
    const id = await job(-3, 5);
    const first = await book(id, 3000);
    expect((await book(id, 2000)).jobDone).toBe(true);
    await reopenJob(id, undefined, db);
    const twice = await book(id, 2000); // the same parts booked again by mistake
    expect(await line(id)).toMatchObject({ made: 7000, status: "done" });

    await expect(undoBooking({ bookingId: twice.booking.id, reason: "" }, db)).rejects.toThrow(/Say why/);
    expect(await undoBooking({ bookingId: twice.booking.id, reason: "Entered twice" }, db)).toMatchObject({ what: expect.stringMatching(/^Took back PB-.* \(2,000 good, 0 rejected\)$/) });
    expect(await line(id)).toMatchObject({ made: 5000, status: "done" }); // still all made: stays done
    const lot = twice.fgLotId!;
    expect(Number((await db.stockBalance.findFirstOrThrow({ where: { lotId: lot } })).qty)).toBe(0);
    expect((await db.stockTransaction.findMany({ where: { lotId: lot }, orderBy: { createdAt: "asc" } })).map((t) => [t.type, Number(t.qty), t.refType]))
      .toEqual([["PRODUCTION_IN", 2000, "PRODUCTION"], ["ADJUST", -2000, "BOOKING_UNDO"]]);
    await expect(undoBooking({ bookingId: twice.booking.id, reason: "again" }, db)).rejects.toThrow(/already gone/);

    // Taking back one it can't do without: the job is short again, so it opens.
    await undoBooking({ bookingId: first.booking.id, reason: "Wrong job" }, db);
    expect(await line(id)).toMatchObject({ made: 2000 });
    expect((await slot(id)).result).toBeNull();
    expect((await unseenChanges(db)).map((c) => c.what)).toEqual([expect.stringMatching(/the job is open again$/), expect.stringMatching(/^Took back/)]);
  });

  it("refuses once the parts have moved on", async () => {
    const id = await job(-3, 5);
    const r = await book(id, 1000);
    const bal = await db.stockBalance.findFirstOrThrow({ where: { lotId: r.fgLotId! } });
    await db.stockTransaction.create({ data: { type: "TRANSFER", lotId: r.fgLotId!, locationId: bal.locationId, qty: -10, refType: "TRANSFER" } });
    await expect(undoBooking({ bookingId: r.booking.id, reason: "Entered twice" }, db)).rejects.toThrow(/checked, counted, packed or moved/);
    expect(await db.productionBooking.count()).toBe(1);
  });
});

describe("done and not done", () => {
  it("frees the machine, tells the planner why, and can be taken back", async () => {
    const id = await job(-3, 5), next = await behind(5, 7);
    await expect(closeJob(id, { result: "DONE" }, db)).rejects.toThrow(/No parts are booked/);
    await expect(closeJob(id, { result: "NOT_DONE", reason: " " }, db)).rejects.toThrow(/Say why/);
    await closeJob(id, { result: "NOT_DONE", reason: "Machine down" }, db);
    expect(hours((await slot(next)).startAt)).toBeLessThan(0.1);
    expect(await line(id)).toMatchObject({ status: "notDone", note: "Machine down" });
    const [c] = await unseenChanges(db);
    expect(c).toMatchObject({ machine: "M-1", part: "FG-1", what: "Not done: 0 of 5,000 made", reason: "Machine down" });
    await reopenJob(id, undefined, db);
    expect(await line(id)).toMatchObject({ status: "notStarted" }); // it never ran
    await markSeen([c.id], db);
    expect((await unseenChanges(db)).map((x) => x.what)).toEqual(["Opened again"]);
    expect((await jobChanges(id, db)).map((x) => x.what)).toEqual(["Opened again", "Not done: 0 of 5,000 made"]); // the job keeps both
  });

  it("a job that never started keeps no machine time, and goes back on when opened again", async () => {
    const id = await job(3, 8), next = await behind(8, 10);
    await closeJob(id, { result: "NOT_DONE", reason: "No material" }, db);
    expect(await line(id)).toMatchObject({ status: "notDone", never: true });
    expect(hours((await slot(next)).startAt)).toBeCloseTo(3, 1);
    expect((await planJobs(db)).jobs.map((j) => j.qty)).toEqual([5000]);
    await reopenJob(id, undefined, db);
    const back = await slot(id);
    expect(hours(back.startAt)).toBeLessThan(0.1);
    expect(back.mouldId).toBe(ids.mould);
    expect(back.endAt.getTime()).toBeGreaterThan(back.startAt.getTime() + HOUR);
    expect(await db.planSlot.count()).toBe(2);
  });
});

describe("changing the job from the floor", () => {
  it("moves a job and its quantity, and writes down what changed", async () => {
    const id = await job(2, 10);
    const news = await editJob({ id, machineId: ids.m2, start: NOW() + 4 * HOUR, qty: 4000, reason: "M-1 heater fault" }, db);
    const s = await slot(id);
    expect([s.machineId, s.qty]).toEqual([ids.m2, 4000]);
    expect(hours(s.startAt)).toBeCloseTo(4, 1);
    expect(news.what).toMatch(/^Quantity 4,000, was 5,000\. Moved to M-2, starting /);
    await expect(editJob({ id, machineId: ids.small, start: null, qty: 4000, reason: "try" }, db)).rejects.toThrow(/needs at least 100 T/);
    await expect(editJob({ id, machineId: ids.m2, start: null, qty: 4000, reason: "try" }, db)).rejects.toThrow(/Nothing is changed/);
    await expect(editJob({ id, machineId: ids.m2, start: null, qty: 3000, reason: "" }, db)).rejects.toThrow(/Say why/);
  });

  it("splits a job that is half made: what is made stays, the rest goes to the other machine", async () => {
    const id = await job(-3, 5);
    await book(id, 2000);
    await expect(editJob({ id, machineId: ids.m1, start: null, qty: 1500, reason: "less" }, db)).rejects.toThrow(/already made/);
    await editJob({ id, machineId: ids.m2, start: null, qty: 5000, reason: "Heater fault" }, db);
    expect(await line(id)).toMatchObject({ status: "notDone", made: 2000, qty: 5000 });
    const rest = await db.planSlot.findFirstOrThrow({ where: { machineId: ids.m2 } });
    expect([rest.qty, rest.demandLineId, rest.result]).toEqual([3000, ids.line, null]);
    expect((await planJobs(db)).jobs).toHaveLength(0); // 2,000 in stock and 3,000 planned
  });

  it("gives a job more time, and the next one waits", async () => {
    const id = await job(-5, -1), next = await behind(-1, 2);
    expect((await productionPlan("past", db)).jobs.find((j) => j.id === id)!.status).toBe("notStarted"); // just after midnight it ended yesterday, so it is not in this week
    const news = await giveMoreTime({ id, end: NOW() + 3 * HOUR, reason: "Slow cycle" }, db);
    expect(news.what).toMatch(/1 later job moved$/);
    expect(hours((await slot(id)).endAt)).toBeCloseTo(3, 1);
    expect(hours((await slot(next)).startAt)).toBeCloseTo(3, 1);
    await expect(giveMoreTime({ id, end: NOW() + HOUR, reason: "less" }, db)).rejects.toThrow(/already has until/);
  });

  it("won't push back a job that is already making parts", async () => {
    const id = await job(-5, -1);
    const next = await job(-1, 2, { demandLineId: null });
    await book(next, 100);
    await expect(giveMoreTime({ id, end: NOW() + 3 * HOUR, reason: "Slow cycle" }, db)).rejects.toThrow(/already started on M-1/);
  });
});

it("shows the planner what was made, and production which lots the store gave", async () => {
  const id = await job(-3, 5);
  await book(id, 700);
  expect(await jobOutcomes([id], db)).toEqual({ [id]: { made: 700, started: true, result: null, note: null } });
  const lot = await db.lot.create({ data: { lotNumber: "LOT-1", supplierLotNo: "S1", itemId: ids.pp, receivedQty: 50, qcStatus: "APPROVED" } });
  const req = await db.materialRequest.create({ data: { requestNumber: "MR-1", machineId: ids.m1, lines: { create: [{ itemId: ids.pp, qty: 50 }] } }, include: { lines: true } });
  await db.issueLine.create({ data: { requestLineId: req.lines[0].id, lotId: lot.id, qty: 50 } });
  const feed = await jobFeed(id, db);
  expect(feed).toMatchObject({ bomId: ids.bom, feed: [{ code: "RM-PP", lots: ["LOT-1"] }] });
});

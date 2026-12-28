import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { atAssembly, checkAssembly, finishAssembly, leaveAssembly, sendForAssembly, undoFinish } from "./assembly";
import { assemblyRuns, assemblyToDo } from "./assembly-parts";
import { inbox } from "./inbox";
import { issueOnSlip, transferStock } from "./inventory";
import { askForAssembly, askForJob } from "./job-materials";
import { releaseWork } from "./release";
import { returnMaterial } from "./returns";
import { countAndStore, sendToFg } from "./stores";
import { storeShelves } from "./store-shelf";
import { workCounts, workOfProduction, workOfStores } from "./work-counts";
import { resolveAccess, SYSTEM_ROLES } from "@/server/auth/permissions";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());
const HOUR = 3_600_000;
let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  const tables = (await db.$queryRawUnsafe<{ tablename: string }[]>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((t) => t.tablename).filter((t) => !["_prisma_migrations", "AccessRole"].includes(t));
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  const wh = await db.warehouse.create({ data: { code: "WH", name: "Main" } });
  const loc = async (code: string, type: "STORAGE" | "STAGING", store?: "RM" | "WIP" | "FG") => (await db.location.create({ data: { code, rack: code.slice(0, 2), shelf: "01", bin: "01", type, store, warehouseId: wh.id } })).id;
  const item = async (code: string, category: "FG" | "BOP" | "RM_RESIN") => (await db.item.create({ data: { code, name: code, category, uom: category === "RM_RESIN" ? "KG" : "NOS" } })).id;
  ids = {
    stg: await loc("STG", "STAGING"), rm: await loc("R1-01-01", "STORAGE", "RM"), wip: await loc("W1-01-01", "STORAGE", "WIP"), fg: await loc("F1-01-01", "STORAGE", "FG"),
    hinge: await item("HINGE", "FG"), plain: await item("PLAIN", "FG"), screw: await item("SCREW", "BOP"), resin: await item("PP", "RM_RESIN"),
    machine: (await db.machine.create({ data: { code: "IMM-1", name: "90T" } })).id, mould: (await db.mould.create({ data: { code: "MLD-1", name: "Hinge", cavities: 1, idealCycleSec: 30 } })).id,
    customer: (await db.customer.create({ data: { code: "APEX", name: "Apex", segment: "AUTOMOTIVE" } })).id,
  };
  const resin = { itemId: ids.resin, kind: "RESIN" as const, pct: 100, stage: "MOULDING" as const };
  ids.bom = (await db.bom.create({ data: { fgItemId: ids.hinge, mouldId: ids.mould, partWeightG: 10, lines: { create: [resin, { itemId: ids.screw, kind: "BOP", qtyPerPart: 4, stage: "ASSEMBLY" }] } } })).id;
  await db.bom.create({ data: { fgItemId: ids.plain, mouldId: ids.mould, partWeightG: 10, lines: { create: [resin] } } });
  await stock("L-SCREW", ids.screw, ids.rm, 5000);
});

const stock = async (lotNumber: string, itemId: string, locationId: string, qty: number, supplierLotNo = "H1") => {
  const lot = await db.lot.create({ data: { lotNumber, itemId, supplierLotNo, receivedQty: qty, qcStatus: "APPROVED", pdiStatus: "PENDING" } });
  await db.stockBalance.create({ data: { lotId: lot.id, locationId, qty } });
  await db.stockTransaction.create({ data: { type: "PRODUCTION_IN", lotId: lot.id, locationId, qty } });
  return lot;
};
/** A run of 100 hinges, moulded and in WIP. */
const moulded = async (planned = true, daysAgo = 0) => {
  const end = Date.now() - HOUR - daysAgo * 24 * HOUR;
  const slot = planned ? await db.planSlot.create({ data: { machineId: ids.machine, mouldId: ids.mould, kind: "JOB", fgItemId: ids.hinge, qty: 100, startAt: new Date(end - 3 * HOUR), endAt: new Date(end), startedAt: new Date(end - 3 * HOUR) } as never }) : null;
  await db.productionBooking.create({ data: { bookingNumber: "PB-1", bomId: ids.bom, machineId: ids.machine, shift: "A", shots: 100, goodParts: 100, planSlotId: slot?.id } });
  await stock("LOT-H", ids.hinge, ids.wip, 100, "PB-1");
  return slot;
};
const send = (qty = 100) => sendForAssembly({ lotNumber: "LOT-H", fromCode: "W1-01-01", qty }, db);
const finish = (qty?: number) => finishAssembly({ lotNumbers: ["LOT-H"], qty }, db);
const ask = () => askForAssembly({ lotNumbers: ["LOT-H"] }, db);
const issue = async (requestId: string, qty?: number) => {
  const l = await db.materialRequestLine.findFirstOrThrow({ where: { requestId, itemId: ids.screw } });
  return (await issueOnSlip([{ requestLineId: l.id, lotNumber: "L-SCREW", locationCode: "R1-01-01", qty: qty ?? Number(l.qty) - Number(l.issuedQty) }], db)).slipNumber;
};
const run = async () => (await assemblyRuns(db))[0];
const role = (key: string) => resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!);

describe("where a lot in WIP goes", () => {
  it("is FG when its BOM adds nothing at assembly, and only assembly when it does, by every way in", async () => {
    await stock("LOT-P", ids.plain, ids.wip, 50); await stock("LOT-S", ids.hinge, ids.stg, 20); await moulded();
    await expect(sendForAssembly({ lotNumber: "LOT-P", fromCode: "W1-01-01", qty: 50 }, db)).rejects.toThrow(/Nothing is added/);
    await sendToFg({ lotNumber: "LOT-P", fromCode: "W1-01-01", toCode: "F1-01-01", qty: 50 }, db);
    const move = { lotNumber: "LOT-H", fromCode: "W1-01-01", toCode: "F1-01-01", qty: 10 };
    await expect(sendToFg(move, db)).rejects.toThrow(/assembled first: its BOM adds SCREW/);
    await expect(transferStock(move, db)).rejects.toThrow(/assembled first/);
    await expect(countAndStore({ lotNumber: "LOT-S", countedQty: 20, toCode: "F1-01-01" }, db)).rejects.toThrow(/assembled first/);
    await countAndStore({ lotNumber: "LOT-S", countedQty: 20, toCode: "W1-01-01" }, db);
  });

  it("opens FG only for the parts QA passed, not for the rest of the same lot", async () => {
    await moulded(); await send(60);
    await issue((await ask()).id); await finish();
    const passed = await checkAssembly({ lotNumber: "LOT-H", good: 60, bad: 0, finalQc: true }, db);
    expect(passed.lotNumber).not.toBe("LOT-H");
    await leaveAssembly({ lotNumbers: [passed.lotNumber], toCode: "W1-01-01" }, db);
    await expect(sendToFg({ lotNumber: "LOT-H", fromCode: "W1-01-01", toCode: "F1-01-01", qty: 40 }, db)).rejects.toThrow(/assembled first/);
    await expect(sendForAssembly({ lotNumber: passed.lotNumber, fromCode: "W1-01-01", qty: 60 }, db)).rejects.toThrow(/assembled already/);
    expect((await releaseWork(db)).parts[0].lots.map((l) => [l.lotNumber, l.to]).sort()).toEqual([["LOT-H", "assembly"], [passed.lotNumber, "fg"]].sort());
    await sendToFg({ lotNumber: passed.lotNumber, fromCode: "W1-01-01", toCode: "F1-01-01", qty: 60 }, db);
  });
});

describe("finishing assembly", () => {
  it("waits for an MR slip and its issue slip when the parts weren't given before", async () => {
    const slot = await moulded(); await send();
    expect(await run()).toMatchObject({ planSlotId: slot!.id, left: 100, stage: "ask", canFinish: 0, slips: [] });
    await expect(finish()).rejects.toThrow(/enough SCREW for 100 parts.*Request the rest first/);
    const mr = await ask();
    expect(await db.materialRequest.findUniqueOrThrow({ where: { id: mr.id }, include: { lines: true } })).toMatchObject({ planSlotId: slot!.id, reason: null, lines: [{ stage: "ASSEMBLY" }] });
    await expect(ask()).rejects.toThrow(/asked for already/);
    await expect(finish()).rejects.toThrow(new RegExp(`${mr.requestNumber} is waiting for the store`));
    expect(await run()).toMatchObject({ stage: "waiting", parts: [{ need: 400, pending: 400, ask: 0 }] });

    await issue(mr.id, 160);
    await expect(finish()).rejects.toThrow(/only for 40/);
    expect(await finish(40)).toBe(40);
    await expect(finish(1)).rejects.toThrow(/only|enough/); // the screws are used
    const slip = await issue(mr.id);
    expect(await run()).toMatchObject({ stage: "ready", canFinish: 60, slips: [{ number: mr.requestNumber, status: "ISSUED" }] });
    expect((await run()).slips[0].issueSlips).toContain(slip);
    expect(await finish()).toBe(60);
    await undoFinish(["LOT-H"], db);
    expect(await run()).toMatchObject({ canFinish: 100 });
    await finish();
    await checkAssembly({ lotNumber: "LOT-H", good: 98, bad: 2, reason: "Cracked", finalQc: true }, db);
    expect((await atAssembly(db)).map((r) => [r.qty, r.passed])).toEqual([[98, true]]);
  });

  it("goes straight on when the screws came with the run's own request, less what was given back", async () => {
    const slot = await moulded();
    const mr = await askForJob({ planSlotId: slot!.id, seen: { requests: 0, jobQty: 100 }, lines: [{ itemId: ids.screw, stage: "ASSEMBLY", qty: 400 }] }, db);
    const slip = await issue(mr.id); await send();
    expect(await run()).toMatchObject({ stage: "ready", canFinish: 100 });
    await returnMaterial({ lotNumber: "L-SCREW", locationCode: "R1-01-01", qty: 40, slip }, db);
    expect(await run()).toMatchObject({ stage: "ask", canFinish: 90, parts: [{ missing: 40 }] });
    await finish(90);
    // What came back is beyond the run's need on paper, so the new slip says why.
    expect((await ask()).reason).toMatch(/assembly/);
  });

  it("asks for parts made outside the plan, or on a run long over, on a slip for the part", async () => {
    await moulded(false); await send();
    const mr = await ask();
    expect(mr).toMatchObject({ planSlotId: null, fgItemId: ids.hinge, machineId: ids.machine });
    await issue(mr.id);
    expect(await finish()).toBe(100);
  });

  it("asks for a run that ended over 30 days ago too", async () => {
    const slot = await moulded(true, 45); await send();
    const mr = await ask();
    expect(mr.planSlotId).toBe(slot!.id);
    await issue(mr.id);
    expect(await finish()).toBe(100);
  });
});

describe("red numbers", () => {
  it("shows a lot on Release while it has to move, then on Assembly, then on Release again once QA passed it", async () => {
    await moulded(); await stock("LOT-P", ids.plain, ids.wip, 50); // nobody ordered the plain part, so it can stay
    const wip = async () => (await workOfStores(await storeShelves(db), role("STORE_INCHARGE"), db)).WIP.toMove;
    const task = async (key: string, who: string) => (await inbox({ id: "u", ...role(who) }, db)).find((t) => t.key === key)?.count ?? 0;
    expect([await wip(), await task("release", "STORE_INCHARGE")]).toEqual([1, 1]);
    const assembly = async () => (await workOfProduction(role("PRODUCTION_LEAD"), db)).assembly;
    expect(await assembly()).toBe(0);
    await send();
    expect([await wip(), await assembly()]).toEqual([0, 1]);
    const mr = await ask();
    expect(await assembly()).toBe(0); // the store's turn
    expect((await workCounts(role("STORE_INCHARGE"), db)).requests).toBe(1);
    await issue(mr.id);
    expect([assemblyToDo(await assemblyRuns(db)), await task("assembling", "PRODUCTION_LEAD")]).toEqual([1, 1]);
    await finish();
    expect(await assembly()).toBe(0);
    await checkAssembly({ lotNumber: "LOT-H", good: 100, bad: 0, finalQc: true }, db);
    expect(await wip()).toBe(1);

    await db.demandLine.create({ data: { customerId: ids.customer, fgItemId: ids.plain, dueDate: new Date(Date.now() + 20 * 24 * HOUR), qty: 30, type: "FIRM" } });
    expect(await releaseWork(db)).toMatchObject({ toFg: 1, back: 1, total: 2 });
  });
});

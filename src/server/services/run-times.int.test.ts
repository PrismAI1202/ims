import { PrismaClient } from "@prisma/client";
import { perHourOf, showPerHour } from "@/lib/run-time";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { HOUR } from "@/lib/plant-time";
import { placeJobs, planContext } from "./planning";
import { removeRunTime, runTimeMoulds, saveRunTime } from "./run-times";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
afterAll(() => db.$disconnect());

let ids: Record<string, string>;

beforeEach(async () => {
  expect(url).toContain("ims_test");
  for (const t of ["MouldMachine", "PlanChange", "PlanSlot", "BomLine", "Bom", "DemandLine", "Customer", "Mould", "Machine", "Item"]) {
    await db.$executeRawUnsafe(`TRUNCATE TABLE "${t}" RESTART IDENTITY CASCADE`);
  }
  const [fast, slow, small] = await Promise.all([["M-1", 200], ["M-2", 200], ["M-3", 50]].map(([code, tonnage]) => db.machine.create({ data: { code: String(code), name: String(code), tonnage: Number(tonnage) } })));
  const mould = await db.mould.create({ data: { code: "MLD-1", name: "Clip", cavities: 4, idealCycleSec: 40, minTonnage: 100 } });
  const fg = await db.item.create({ data: { code: "FG-1", name: "Clip", category: "FG" } });
  const pp = await db.item.create({ data: { code: "RM-PP", name: "PP", category: "RM_RESIN" } });
  await db.bom.create({ data: { fgItemId: fg.id, mouldId: mould.id, partWeightG: 10, lines: { create: [{ itemId: pp.id, kind: "RESIN", pct: 100 }] } } });
  ids = { fast: fast.id, slow: slow.id, small: small.id, mould: mould.id, fg: fg.id };
});

describe("run times", () => {
  it("are saved per machine as seconds per shot and planned with the machine's own time and setup", async () => {
    // 300 parts an hour on M-1 = 12 s per part = 48 s a shot with 4 cavities.
    await saveRunTime({ mouldId: ids.mould, machineId: ids.fast, secPerPart: 3600 / 300, setupMin: 20 }, db);
    const row = await db.mouldMachine.findFirstOrThrow({ where: { machineId: ids.fast } });
    expect(Number(row.cycleSec)).toBe(48);

    const ctx = await planContext(db);
    expect(ctx.parts[ids.fg].times?.[ids.fast]).toEqual({ secPerPart: 12, changeMin: 20 });
    expect(ctx.parts[ids.fg].secPerPart).toBe(10); // the mould's own 40 s ÷ 4, for M-2

    // 1,020 parts x 12 s at 85% = 4 h, plus the 20-minute setup.
    const start = Date.now() + 2 * HOUR;
    await placeJobs([{ machineId: ids.fast, fgItemId: ids.fg, qty: 1020, start, forStock: true }], { anyMaterial: true }, db);
    const slot = await db.planSlot.findFirstOrThrow({ where: { machineId: ids.fast } });
    expect(slot.setupMin).toBe(20);
    expect((slot.endAt.getTime() - slot.startAt.getTime()) / 60000).toBe(260);
  });

  it("give a job that is past its planned start, but not started, its new length; a running one keeps its own", async () => {
    const start = Date.now() - HOUR, add = (startedAt: Date | null, machineId: string) => db.planSlot.create({ data: { machineId, startAt: new Date(start), endAt: new Date(start + 100 * HOUR), setupMin: 60, qty: 10200, kind: "JOB", mouldId: ids.mould, fgItemId: ids.fg, startedAt } });
    const waiting = await add(null, ids.fast), running = await add(new Date(start), ids.slow);
    const hours = async (id: string) => { const s = await db.planSlot.findUniqueOrThrow({ where: { id } }); return [s.startAt.getTime() - start, (s.endAt.getTime() - s.startAt.getTime()) / HOUR]; };
    await saveRunTime({ mouldId: ids.mould, machineId: ids.fast, secPerPart: 3, setupMin: 60 }, db); // 10,200 x 3 s at 85% = 10 h
    await saveRunTime({ mouldId: ids.mould, machineId: ids.slow, secPerPart: 3, setupMin: 60 }, db);
    expect(await hours(waiting.id)).toEqual([0, 11]);
    expect(await hours(running.id)).toEqual([0, 100]);
  });

  it("set the mould's own time on Default, use the mould's cavities, and keep the shot when the cavities change", async () => {
    await saveRunTime({ mouldId: ids.mould, machineId: ids.fast, secPerPart: 12, setupMin: null }, db);
    await saveRunTime({ mouldId: ids.mould, machineId: null, secPerPart: 15, setupMin: 45 }, db);
    let mould = await db.mould.findUniqueOrThrow({ where: { id: ids.mould } });
    expect([mould.cavities, Number(mould.idealCycleSec), mould.changeMin]).toEqual([4, 60, 45]); // 15 s a part x 4 cavities
    // A cavity blocked: changed in the mould's details. The shot stays 48 s on M-1, so each part now takes 24 s.
    mould = await db.mould.update({ where: { id: ids.mould }, data: { cavities: 2 } });
    const [m] = await runTimeMoulds(db);
    expect(m.own).toMatchObject({ cycleSec: 60, setupMin: 45, cavities: 2 });
    expect(m.machines[0]).toMatchObject({ machine: "M-1", cycleSec: 48 });
    const ctx = await planContext(db);
    expect(ctx.parts[ids.fg].times?.[ids.fast].secPerPart).toBe(24);
  });

  it("refuse a machine too small for the mould and nonsense figures, and can be taken off", async () => {
    await expect(saveRunTime({ mouldId: ids.mould, machineId: ids.small, secPerPart: 12, setupMin: null }, db)).rejects.toThrow(/needs at least 100 T/);
    await expect(saveRunTime({ mouldId: ids.mould, machineId: ids.fast, secPerPart: 0, setupMin: null }, db)).rejects.toThrow(/parts per hour/);
    await saveRunTime({ mouldId: ids.mould, machineId: ids.fast, secPerPart: 12, setupMin: null }, db);
    const row = await db.mouldMachine.findFirstOrThrow();
    await removeRunTime(row.id, db);
    expect(await db.mouldMachine.count()).toBe(0);
    await expect(removeRunTime(row.id, db)).rejects.toThrow(/already gone/);
  });

  it("gives back the parts per hour that was typed, whatever the cavities", async () => {
    await db.mould.update({ where: { id: ids.mould }, data: { cavities: 7 } });
    for (const typed of [1700, 1021, 333.33, 47]) {
      for (const machineId of [null, ids.fast]) {
        await saveRunTime({ mouldId: ids.mould, machineId, secPerPart: 3600 / typed, setupMin: null }, db);
        const cycle = machineId ? (await db.mouldMachine.findFirstOrThrow({ where: { machineId } })).cycleSec : (await db.mould.findUniqueOrThrow({ where: { id: ids.mould } })).idealCycleSec;
        expect(showPerHour(perHourOf(Number(cycle) / 7))).toBe(String(typed));
      }
    }
  });
});

import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { cycleOf, runTimeProblem } from "@/lib/run-time";
import { DomainError } from "./inventory";
import { planRates, recalculatePlan } from "./planning";

// Run times: how fast each mould makes parts, on any machine (the mould's own cycle and change time) and on each machine it has a
// time for (MouldMachine). The machine plan reads both through planContext; this is the Moulds & Machines table that sets them.

type Db = PrismaClient;

export interface RunTimeRow {
  /** null on the mould's own row ("Default"). */
  id: string | null;
  mouldId: string; mould: string; mouldName: string; parts: string[]; cavities: number; minTonnage: number | null; active: boolean;
  machineId: string | null; machine: string | null; tonnage: number | null; home: boolean;
  /** Seconds per shot; null when not set yet. */
  cycleSec: number | null;
  setupMin: number | null;
}

export interface RunTimeMould {
  id: string; code: string; name: string; parts: string[]; cavities: number; minTonnage: number | null; active: boolean; homeMachineId: string | null;
  own: RunTimeRow; machines: RunTimeRow[];
}

/** Every mould with its own run time and one row per machine it has a time on, by mould code then machine code. */
export async function runTimeMoulds(db: Db = defaultDb, opts: { includeRetired?: boolean } = {}): Promise<RunTimeMould[]> {
  const moulds = await db.mould.findMany({
    where: opts.includeRetired ? {} : { active: true }, orderBy: { code: "asc" },
    include: { boms: { select: { fgItem: { select: { code: true } } } }, runTimes: { include: { machine: true }, orderBy: { machine: { code: "asc" } } } },
  });
  return moulds.map((m) => {
    const base = { mouldId: m.id, mould: m.code, mouldName: m.name, parts: m.boms.map((b) => b.fgItem.code), cavities: m.cavities, minTonnage: m.minTonnage, active: m.active };
    return {
      id: m.id, code: m.code, name: m.name, parts: base.parts, cavities: m.cavities, minTonnage: m.minTonnage, active: m.active, homeMachineId: m.machineId,
      own: { ...base, id: null, machineId: null, machine: null, tonnage: null, home: false, cycleSec: m.idealCycleSec === null ? null : Number(m.idealCycleSec), setupMin: m.changeMin },
      machines: m.runTimes.map((t) => ({
        ...base, id: t.id, machineId: t.machineId, machine: t.machine.code, tonnage: t.machine.tonnage, home: t.machineId === m.machineId,
        cycleSec: Number(t.cycleSec), setupMin: t.setupMin,
      })),
    };
  });
}

export interface SaveRunTime {
  mouldId: string;
  /** null: the mould's own time, used on machines with no time of their own. */
  machineId: string | null;
  secPerPart: number; setupMin: number | null;
}

/**
 * Saves how fast a mould runs, from seconds per part (3600 ÷ the parts per hour typed in the table), as seconds per shot with the
 * mould's cavities (changed only in the mould's details). Jobs not started yet are worked out again with the new times.
 */
export async function saveRunTime(input: SaveRunTime, db: Db = defaultDb) {
  const mould = await db.mould.findUnique({ where: { id: input.mouldId } });
  if (!mould || !mould.active) throw new DomainError("That mould is not in service.");
  const bad = runTimeProblem({ ...input, cavities: mould.cavities });
  if (bad) throw new DomainError(bad.message, bad.fields);
  const cycle = Math.round(cycleOf(input.secPerPart, mould.cavities) * 1e6) / 1e6; // fine enough to give back the parts per hour that was typed
  const was = await planRates(db);
  await db.$transaction(async (tx) => {
    if (input.machineId === null) {
      await tx.mould.update({ where: { id: mould.id }, data: { idealCycleSec: cycle, changeMin: input.setupMin } });
      return;
    }
    const machine = await tx.machine.findUnique({ where: { id: input.machineId } });
    if (!machine || !machine.active) throw new DomainError("Choose a machine that is in service.", ["machineId"]);
    if (mould.minTonnage && (machine.tonnage ?? 0) < mould.minTonnage) throw new DomainError(`${machine.code} is ${machine.tonnage ?? "?"} T. ${mould.code} needs at least ${mould.minTonnage} T.`, ["machineId"]);
    const data = { cycleSec: cycle, setupMin: input.setupMin };
    await tx.mouldMachine.upsert({ where: { mouldId_machineId: { mouldId: mould.id, machineId: machine.id } }, create: { mouldId: mould.id, machineId: machine.id, ...data }, update: data });
  });
  await recalculatePlan(was, db);
}

/** Takes a machine's time off a mould: the plan goes back to the mould's own time there. */
export async function removeRunTime(id: string, db: Db = defaultDb) {
  const row = await db.mouldMachine.findUnique({ where: { id } });
  if (!row) throw new DomainError("That run time is already gone.");
  const was = await planRates(db);
  await db.mouldMachine.delete({ where: { id } });
  await recalculatePlan(was, db);
}

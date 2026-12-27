import type { Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { DomainError } from "./inventory";

type Db = PrismaClient;

export const DEFAULT_SHIFT_MINUTES = 480;

/** Length of one production shift in minutes; planned time for OEE is this per machine-shift. */
export async function getShiftMinutes(db: Db = defaultDb): Promise<number> {
  const row = await db.appSetting.findUnique({ where: { key: "shiftMinutes" } });
  const n = Number(row?.value);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_SHIFT_MINUTES;
}

export async function setShiftMinutes(minutes: number, db: Db = defaultDb) {
  if (!Number.isInteger(minutes) || minutes < 60 || minutes > 720) throw new DomainError("A shift must be between 60 and 720 minutes.");
  await db.appSetting.upsert({ where: { key: "shiftMinutes" }, update: { value: String(minutes) }, create: { key: "shiftMinutes", value: String(minutes) } });
}

export const DEFAULT_MOULD_CHANGE_MIN = 60;

/** Minutes to take one mould out of a machine and fit the next, for moulds without a time of their own. */
export async function getMouldChangeMin(db: Db | Prisma.TransactionClient = defaultDb): Promise<number> {
  const n = Number((await db.appSetting.findUnique({ where: { key: "mouldChangeMin" } }))?.value ?? NaN);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MOULD_CHANGE_MIN;
}

/** Use `setMouldChange` in planning.ts, which also works the plan out again. */
export async function saveMouldChangeMin(minutes: number, db: Db | Prisma.TransactionClient = defaultDb) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw new DomainError("Mould change time must be between 0 and 1,440 whole minutes.", ["minutes"]);
  await db.appSetting.upsert({ where: { key: "mouldChangeMin" }, update: { value: String(minutes) }, create: { key: "mouldChangeMin", value: String(minutes) } });
}

export const DEFAULT_PLAN_OEE_PCT = 85;

/** The OEE the machine plan allows for: a job runs quantity x time per part / this share, so stops, start-up and rejects fit in. */
export async function getPlanOeePct(db: Db | Prisma.TransactionClient = defaultDb): Promise<number> {
  const n = Number((await db.appSetting.findUnique({ where: { key: "planOeePct" } }))?.value ?? NaN);
  return Number.isInteger(n) && n >= MIN_OEE_PCT && n <= 100 ? n : DEFAULT_PLAN_OEE_PCT;
}
export const MIN_OEE_PCT = 30;
export const checkOeePct = (pct: number, field = "oeePct") => {
  if (!Number.isInteger(pct) || pct < MIN_OEE_PCT || pct > 100) throw new DomainError(`OEE must be a whole % from ${MIN_OEE_PCT} to 100.`, [field]);
};
/** Use `setPlanOee` in planning.ts, which also works the plan out again. */
export async function savePlanOeePct(pct: number, db: Db | Prisma.TransactionClient = defaultDb) {
  checkOeePct(pct);
  await db.appSetting.upsert({ where: { key: "planOeePct" }, update: { value: String(pct) }, create: { key: "planOeePct", value: String(pct) } });
}

// Plant rules an admin can switch on or off under Settings. Stored as "1" / "0" in AppSetting.
export const PLANT_RULES = {
  requirePdi: { label: "Final inspection (PDI) required before packing", default: true },
  requireFirstOff: { label: "First-off approval required before production can be booked", default: false },
  requireFirstQc: { label: "First QC after moulding: booked parts wait in staging until QA passes them", default: true },
} as const;
export type PlantRule = keyof typeof PLANT_RULES;

export async function getRule(rule: PlantRule, db: Db = defaultDb): Promise<boolean> {
  const row = await db.appSetting.findUnique({ where: { key: rule } });
  return row ? row.value === "1" : PLANT_RULES[rule].default;
}

export async function setRule(rule: PlantRule, on: boolean, db: Db = defaultDb) {
  await db.appSetting.upsert({ where: { key: rule }, update: { value: on ? "1" : "0" }, create: { key: rule, value: on ? "1" : "0" } });
}

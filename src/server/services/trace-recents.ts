import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { findCode, typeOf } from "./trace-find";

type Db = PrismaClient;
export interface RecentSearch { code: string; type: string }

const SHOWN = 8, KEPT = 20;

/** A user's own recent searches, newest first. */
export async function recentTraces(userId: string, db: Db = defaultDb): Promise<RecentSearch[]> {
  return db.recentTrace.findMany({ where: { userId }, orderBy: { at: "desc" }, take: SHOWN, select: { code: true, type: true } });
}

/** Remembers a search, under the code's own spelling. A code that finds nothing is not kept; the same code again moves to the top. */
export async function rememberTrace(userId: string, raw: string, db: Db = defaultDb): Promise<boolean> {
  const f = await findCode(raw, db);
  if (!f) return false;
  const type = typeOf(f), at = new Date();
  await db.recentTrace.upsert({ where: { userId_code: { userId, code: f.code } }, create: { userId, code: f.code, type, at }, update: { type, at } });
  const old = await db.recentTrace.findMany({ where: { userId }, orderBy: { at: "desc" }, skip: KEPT, select: { id: true } });
  if (old.length) await db.recentTrace.deleteMany({ where: { id: { in: old.map((x) => x.id) } } });
  return true;
}

export async function clearRecentTraces(userId: string, db: Db = defaultDb): Promise<void> {
  await db.recentTrace.deleteMany({ where: { userId } });
}

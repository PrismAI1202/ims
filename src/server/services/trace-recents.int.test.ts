import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { suggestCodes } from "./trace-find";
import { clearRecentTraces, recentTraces, rememberTrace } from "./trace-recents";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://ims:ims@localhost:5433/ims_test?schema=public";
const db = new PrismaClient({ datasourceUrl: url });
const EMAILS = ["recent-a@test.local", "recent-b@test.local"];
const cleanUp = async () => {
  await db.user.deleteMany({ where: { email: { in: EMAILS } } });
  await db.item.deleteMany({ where: { code: { startsWith: "RT-" } } });
};
afterAll(async () => { await cleanUp(); await db.$disconnect(); });

let a = "", b = "";
beforeEach(async () => {
  expect(url).toContain("ims_test");
  await cleanUp();
  const user = async (email: string) => (await db.user.create({ data: { email, name: email, passwordHash: "x", role: "ADMIN" } })).id;
  a = await user(EMAILS[0]); b = await user(EMAILS[1]);
  await db.item.createMany({ data: Array.from({ length: 21 }, (_, i) => ({ code: `RT-${i + 1}`, name: `Recent ${i + 1}`, category: i === 0 ? "FG" as const : "RM_RESIN" as const })) });
});
const codes = async (id: string) => (await recentTraces(id, db)).map((r) => r.code);

describe("recent searches", () => {
  it("lists the newest first, and the same code again moves up instead of showing twice", async () => {
    for (const c of ["RT-1", "RT-2", "RT-1"]) await rememberTrace(a, c, db);
    expect(await recentTraces(a, db)).toEqual([{ code: "RT-1", type: "FG part" }, { code: "RT-2", type: "Item" }]);
  });
  it("keeps the code's own spelling, and nothing for a code that doesn't exist", async () => {
    expect(await rememberTrace(a, " rt-3 ", db)).toBe(true);
    expect(await rememberTrace(a, "RT-NOPE", db)).toBe(false);
    expect(await codes(a)).toEqual(["RT-3"]);
  });
  it("shows eight and forgets the oldest past twenty", async () => {
    for (let i = 1; i <= 21; i++) await rememberTrace(a, `RT-${i}`, db);
    expect(await codes(a)).toEqual(["RT-21", "RT-20", "RT-19", "RT-18", "RT-17", "RT-16", "RT-15", "RT-14"]);
    expect(await db.recentTrace.count({ where: { userId: a } })).toBe(20);
    expect(await db.recentTrace.count({ where: { userId: a, code: "RT-1" } })).toBe(0);
  });
  it("is each user's own: neither seen nor cleared by somebody else, and gone with the user", async () => {
    await rememberTrace(a, "RT-1", db); await rememberTrace(b, "RT-2", db);
    expect([await codes(a), await codes(b)]).toEqual([["RT-1"], ["RT-2"]]);
    await clearRecentTraces(a, db);
    expect([await codes(a), await codes(b)]).toEqual([[], ["RT-2"]]);
    await db.user.delete({ where: { id: b } });
    expect(await db.recentTrace.count({ where: { userId: b } })).toBe(0);
  });
});

describe("suggestions for one start card", () => {
  it("leaves the other kinds out", async () => {
    expect((await suggestCodes("RT-1", db, "finished")).map((s) => s.code)).toEqual(["RT-1"]);
    expect((await suggestCodes("RT-1", db, "material")).every((s) => s.type === "Item")).toBe(true);
    expect(await suggestCodes("RT-1", db, "order")).toEqual([]);
  });
});

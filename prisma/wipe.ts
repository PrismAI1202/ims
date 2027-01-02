// Shared by the scripts that clear the plant and load sample data (demo-reset.ts, dryrun-reset.ts).
// Users, roles, API tokens, push subscriptions, settings and the default QC checks are kept, so people stay signed in and keep their access.
import type { PrismaClient } from "@prisma/client";

const KEEP = new Set(["User", "AccessRole", "ApiToken", "PushSubscription", "AppSetting", "QcDefaultCheck", "_prisma_migrations"]);

/** Says which database it is about to wipe, and stops without --yes, or when it isn't on this machine unless DEMO_RESET_HOSTED=1. */
export async function wipePlant(prisma: PrismaClient) {
  const url = new URL(process.env.DATABASE_URL ?? "postgresql://missing");
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  console.log(`Database: ${url.hostname}:${url.port || "5432"}${url.pathname}  (${local ? "this machine" : "HOSTED"})`);
  if (!process.argv.includes("--yes")) { console.error("Not wiping anything. Re-run with --yes to confirm."); process.exit(1); }
  if (!local && process.env.DEMO_RESET_HOSTED !== "1") { console.error("This is not a local database. Set DEMO_RESET_HOSTED=1 as well to wipe it."); process.exit(1); }

  const [lots, pos, orders] = await Promise.all([prisma.lot.count(), prisma.purchaseOrder.count(), prisma.demandLine.count()]);
  console.log(`About to delete the plant data: ${lots} lots, ${pos} purchase orders, ${orders} customer order lines, and everything linked to them.`);

  const tables = (await prisma.$queryRawUnsafe<{ tablename: string }[]>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`))
    .map((t) => t.tablename).filter((t) => !KEEP.has(t));
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  console.log(`Cleared ${tables.length} tables.`);
}

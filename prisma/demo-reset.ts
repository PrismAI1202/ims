// Wipes the plant's data and loads the demo fresh (prisma/seed-demo.ts). Users, roles, API tokens, push subscriptions and settings
// are kept, so people stay signed in and keep their access. Dates in the demo are relative to the day this runs, so run it again
// the day before a demo to bring everything up to date.
//
//   npm run demo:reset -- --yes
//   DATABASE_URL="<direct connection string>" DEMO_RESET_HOSTED=1 npm run demo:reset -- --yes     (a hosted database)
//
// It refuses to run without --yes, and refuses a database that is not on this machine unless DEMO_RESET_HOSTED=1 is set, so a
// stray DATABASE_URL cannot wipe the wrong place. It prints exactly which database it is about to wipe.
import { PrismaClient } from "@prisma/client";
import { loadAllDemo } from "./seed-demo";
import { wipePlant } from "./wipe";

const prisma = new PrismaClient();

async function main() {
  await wipePlant(prisma);
  console.log("Loading the demo…");
  await loadAllDemo();
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());

// Made-up contact details for sample suppliers and customers, so the screens have something to show. Only blank fields are filled, so
// anything real that was typed in stays. The phone numbers start with 00000, which no Indian number does: they can't ring anyone.
//
//   npx tsx --env-file=.env prisma/dummy-contacts.ts     (a database on this machine only; the sample data loaders call it themselves)
import { pathToFileURL } from "node:url";
import { PrismaClient } from "@prisma/client";

const PLACES = [
  "Bhosari, Pune, Maharashtra 411026", "Vapi, Gujarat 396195", "Ambattur, Chennai, Tamil Nadu 600058", "Faridabad, Haryana 121003", "Naroda, Ahmedabad, Gujarat 382330", "Rabale, Navi Mumbai, Maharashtra 400701",
  "Bommasandra, Bengaluru, Karnataka 560099", "Waluj, Aurangabad, Maharashtra 431136", "Pithampur, Madhya Pradesh 454775", "Cherlapally, Hyderabad, Telangana 500051", "Kundli, Sonipat, Haryana 131028", "Satpur, Nashik, Maharashtra 422007",
];
const PEOPLE = ["Sample Contact A", "Sample Contact B", "Sample Contact C", "Sample Contact D"];

export async function fillDummyContacts(db: PrismaClient) {
  const details = (code: string, i: number, kind: 1 | 2) => ({
    contactName: PEOPLE[i % PEOPLE.length], phone: `+91 00000 ${kind}${String(i + 1).padStart(4, "0")}`, email: `${code.toLowerCase().replace(/[^a-z0-9]+/g, "-")}@example.com`,
    address: `Plot ${(kind === 1 ? 10 : 110) + i * 7}, Sample Industrial Estate, ${PLACES[(i + (kind === 2 ? 5 : 0)) % PLACES.length]}`,
  });
  const blanks = <T extends object>(row: T, fill: ReturnType<typeof details>) => Object.fromEntries(Object.entries(fill).filter(([k]) => !row[k as keyof T]));
  const [suppliers, customers] = await Promise.all([db.supplier.findMany({ orderBy: { code: "asc" } }), db.customer.findMany({ orderBy: { code: "asc" } })]);
  for (const [i, s] of suppliers.entries()) await db.supplier.update({ where: { id: s.id }, data: blanks(s, details(s.code, i, 1)) });
  for (const [i, c] of customers.entries()) await db.customer.update({ where: { id: c.id }, data: blanks(c, details(c.code, i, 2)) });
  return { suppliers: suppliers.length, customers: customers.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) { console.error(`Not a local database (${host}). Dummy contacts are for sample data only.`); process.exit(1); }
  const db = new PrismaClient();
  fillDummyContacts(db).then((n) => console.log(`Dummy contacts filled in: ${n.suppliers} suppliers, ${n.customers} customers.`)).catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
}

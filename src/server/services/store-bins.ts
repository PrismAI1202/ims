import type { Prisma, PrismaClient } from "@prisma/client";
import { storeOfLocation, type StoreKind } from "@/lib/stores";

type Db = PrismaClient | Prisma.TransactionClient;

/** Active storage bins with the store each belongs to (set on the bin, or read from its rack name). */
export async function storageBins(db: Db) {
  const bins = await db.location.findMany({ where: { type: "STORAGE", active: true }, orderBy: { code: "asc" } });
  return bins.map((b) => ({ ...b, storeKind: storeOfLocation(b) }));
}

/**
 * Where something lands when nobody picked a bin: the first bin of the first store in `prefer` that has one, else the first
 * storage bin at all (a plant whose racks carry no store yet keeps working as before).
 */
export async function defaultBin(db: Db, prefer: StoreKind[]) {
  const bins = await storageBins(db);
  for (const kind of prefer) {
    const hit = bins.find((b) => b.storeKind === kind);
    if (hit) return hit;
  }
  return bins[0] ?? null;
}

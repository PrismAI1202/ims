import type { PrismaClient } from "@prisma/client";

// Regrind is an alternate of a BOM, never a default line. Data loaded in bulk with old-style regrind lines (the large sample plant)
// is put right here, the same way migration 20261225100000_bom_alternates moved the stored BOMs: each regrind line becomes regrind
// allowed in place of the BOM's main resin up to its %, that % goes back onto the resin, and grades QA approved are allowed for the
// BOMs that use their material.
export async function moveRegrindToAlternates(db: PrismaClient) {
  await db.$transaction([
    db.$executeRawUnsafe(`CREATE TEMP TABLE "_rg" ON COMMIT DROP AS
      SELECT l.id, l."bomId", l."itemId", l.pct,
        (SELECT r."itemId" FROM "BomLine" r WHERE r."bomId" = l."bomId" AND r.kind = 'RESIN' ORDER BY r.pct DESC NULLS LAST, r.id LIMIT 1) AS resin
      FROM "BomLine" l WHERE l.kind = 'REGRIND'`),
    db.$executeRawUnsafe(`INSERT INTO "BomAlternate" (id, "bomId", "forItemId", kind, "itemId", "maxPct")
      SELECT 'bma_' || id, "bomId", resin, 'REGRIND', "itemId", pct FROM "_rg" WHERE resin IS NOT NULL ON CONFLICT DO NOTHING`),
    db.$executeRawUnsafe(`UPDATE "BomLine" r SET pct = r.pct + s.total
      FROM (SELECT "bomId", resin, SUM(COALESCE(pct, 0)) AS total FROM "_rg" WHERE resin IS NOT NULL GROUP BY "bomId", resin) s
      WHERE r."bomId" = s."bomId" AND r."itemId" = s.resin AND r.kind = 'RESIN'`),
    db.$executeRawUnsafe(`DELETE FROM "BomLine" WHERE id IN (SELECT id FROM "_rg" WHERE resin IS NOT NULL)`),
    db.$executeRawUnsafe(`INSERT INTO "BomAlternate" (id, "bomId", "forItemId", kind, "gradeId")
      SELECT 'bmg_' || md5(l."bomId" || g.id), l."bomId", l."itemId", 'GRADE', g.id
      FROM "BomLine" l JOIN "EquivalentGroup" eg ON eg."itemId" = l."itemId" JOIN "EquivalentGrade" g ON g."groupId" = eg.id AND g.status = 'APPROVED'
      ON CONFLICT DO NOTHING`),
  ]);
}

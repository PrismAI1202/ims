-- CreateEnum
CREATE TYPE "BomAltKind" AS ENUM ('GRADE', 'REGRIND');

-- CreateTable
CREATE TABLE "BomAlternate" (
    "id" TEXT NOT NULL,
    "bomId" TEXT NOT NULL,
    "forItemId" TEXT NOT NULL,
    "kind" "BomAltKind" NOT NULL,
    "gradeId" TEXT,
    "itemId" TEXT,
    "maxPct" DECIMAL(7,3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BomAlternate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BomAlternate_bomId_idx" ON "BomAlternate"("bomId");

-- CreateIndex
CREATE UNIQUE INDEX "BomAlternate_bomId_gradeId_key" ON "BomAlternate"("bomId", "gradeId");

-- CreateIndex
CREATE UNIQUE INDEX "BomAlternate_bomId_itemId_key" ON "BomAlternate"("bomId", "itemId");

-- AddForeignKey
ALTER TABLE "BomAlternate" ADD CONSTRAINT "BomAlternate_bomId_fkey" FOREIGN KEY ("bomId") REFERENCES "Bom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomAlternate" ADD CONSTRAINT "BomAlternate_forItemId_fkey" FOREIGN KEY ("forItemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomAlternate" ADD CONSTRAINT "BomAlternate_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "EquivalentGrade"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomAlternate" ADD CONSTRAINT "BomAlternate_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Regrind leaves the default BOM. Each regrind line becomes an alternate of the BOM's main resin, allowed up to the same % of the
-- shot weight, and its % goes back onto that resin, so resin + masterbatch still add up to 100.
CREATE TEMP TABLE "_rg" AS
SELECT l.id, l."bomId", l."itemId", l.pct,
  (SELECT r."itemId" FROM "BomLine" r WHERE r."bomId" = l."bomId" AND r.kind = 'RESIN' ORDER BY r.pct DESC NULLS LAST, r.id LIMIT 1) AS resin
FROM "BomLine" l WHERE l.kind = 'REGRIND';

INSERT INTO "BomAlternate" (id, "bomId", "forItemId", kind, "itemId", "maxPct")
SELECT 'bma_' || id, "bomId", resin, 'REGRIND', "itemId", pct FROM "_rg" WHERE resin IS NOT NULL
ON CONFLICT DO NOTHING;

UPDATE "BomLine" r SET pct = r.pct + s.total
FROM (SELECT "bomId", resin, SUM(COALESCE(pct, 0)) AS total FROM "_rg" WHERE resin IS NOT NULL GROUP BY "bomId", resin) s
WHERE r."bomId" = s."bomId" AND r."itemId" = s.resin AND r.kind = 'RESIN';

DELETE FROM "BomLine" WHERE id IN (SELECT id FROM "_rg" WHERE resin IS NOT NULL);
DROP TABLE "_rg";

-- Grades QA has approved stay usable: each is linked to every BOM that uses its material.
INSERT INTO "BomAlternate" (id, "bomId", "forItemId", kind, "gradeId")
SELECT 'bmg_' || md5(l."bomId" || g.id), l."bomId", l."itemId", 'GRADE', g.id
FROM "BomLine" l
JOIN "EquivalentGroup" eg ON eg."itemId" = l."itemId"
JOIN "EquivalentGrade" g ON g."groupId" = eg.id AND g.status = 'APPROVED'
ON CONFLICT DO NOTHING;

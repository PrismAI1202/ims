-- Count & label splits a received lot into packs ("sack 3 of 80"), each its own lot under its parent. The packs keep the parent's
-- GRN line, so a GRN line can now hold several lots.
DROP INDEX "Lot_grnLineId_key";
CREATE INDEX "Lot_grnLineId_idx" ON "Lot"("grnLineId");

ALTER TABLE "Lot" ADD COLUMN "packNo" INTEGER,
ADD COLUMN "parentLotId" TEXT;
CREATE INDEX "Lot_parentLotId_idx" ON "Lot"("parentLotId");
ALTER TABLE "Lot" ADD CONSTRAINT "Lot_parentLotId_fkey" FOREIGN KEY ("parentLotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Issue desk: an issue off the BOM (more or less than asked, or regrind in the blend) carries its reason.
ALTER TABLE "IssueLine" ADD COLUMN "varianceReason" TEXT;

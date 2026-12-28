-- Bought-out parts taken out of rejected parts before regrind: how many came out good (their own lot in staging) and how many were scrapped.
CREATE TABLE "BopRecovery" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "goodQty" DECIMAL(14,3) NOT NULL,
    "scrapQty" DECIMAL(14,3) NOT NULL,
    "lotId" TEXT,
    "inspectionId" TEXT,
    "dispositionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BopRecovery_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BopRecovery_inspectionId_idx" ON "BopRecovery"("inspectionId");
CREATE INDEX "BopRecovery_dispositionId_idx" ON "BopRecovery"("dispositionId");
ALTER TABLE "BopRecovery" ADD CONSTRAINT "BopRecovery_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BopRecovery" ADD CONSTRAINT "BopRecovery_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BopRecovery" ADD CONSTRAINT "BopRecovery_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "QcInspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BopRecovery" ADD CONSTRAINT "BopRecovery_dispositionId_fkey" FOREIGN KEY ("dispositionId") REFERENCES "ScrapDisposition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Which blend a regrind item is made from, for one the app added when QA first reground parts of that blend.
ALTER TABLE "Item" ADD COLUMN "regrindOf" TEXT;
CREATE UNIQUE INDEX "Item_regrindOf_key" ON "Item"("regrindOf");

-- Parts out for assembly stay in stock, at a place of their own (created the first time parts are sent).
ALTER TYPE "LocationType" ADD VALUE 'ASSEMBLY';

-- The store's day-end count of consumables: what was there, what was counted, and so what was used.
CREATE TABLE "ConsumableCount" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "systemQty" DECIMAL(14,3) NOT NULL,
    "countedQty" DECIMAL(14,3) NOT NULL,
    "countedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsumableCount_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ConsumableCount_itemId_createdAt_idx" ON "ConsumableCount"("itemId", "createdAt");
ALTER TABLE "ConsumableCount" ADD CONSTRAINT "ConsumableCount_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

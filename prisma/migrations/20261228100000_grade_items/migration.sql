-- A grade can be a Masters item of its own (an alternate product), not only the group's item from another supplier.
ALTER TABLE "EquivalentGrade" ADD COLUMN "itemId" TEXT;
CREATE INDEX "EquivalentGrade_itemId_idx" ON "EquivalentGrade"("itemId");
ALTER TABLE "EquivalentGrade" ADD CONSTRAINT "EquivalentGrade_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

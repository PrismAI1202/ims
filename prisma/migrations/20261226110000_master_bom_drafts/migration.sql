-- Master BOMs (an assembly made from other finished parts) and BOM drafts (a BOM saved before it is finished).
-- CreateEnum
CREATE TYPE "BomDraftKind" AS ENUM ('PART', 'MASTER');

-- CreateTable
CREATE TABLE "MasterBom" (
    "id" TEXT NOT NULL,
    "fgItemId" TEXT NOT NULL,
    "model" TEXT,
    "defaultQty" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MasterBom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MasterBomLine" (
    "id" TEXT NOT NULL,
    "masterBomId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(12,4) NOT NULL,
    "supplierId" TEXT,

    CONSTRAINT "MasterBomLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MasterBomCustomer" (
    "masterBomId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,

    CONSTRAINT "MasterBomCustomer_pkey" PRIMARY KEY ("masterBomId","customerId")
);

-- CreateTable
CREATE TABLE "BomDraft" (
    "id" TEXT NOT NULL,
    "kind" "BomDraftKind" NOT NULL DEFAULT 'PART',
    "fgItemId" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BomDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MasterBom_fgItemId_key" ON "MasterBom"("fgItemId");

-- CreateIndex
CREATE INDEX "MasterBomLine_masterBomId_idx" ON "MasterBomLine"("masterBomId");

-- CreateIndex
CREATE INDEX "BomDraft_fgItemId_idx" ON "BomDraft"("fgItemId");

-- AddForeignKey
ALTER TABLE "MasterBom" ADD CONSTRAINT "MasterBom_fgItemId_fkey" FOREIGN KEY ("fgItemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MasterBomLine" ADD CONSTRAINT "MasterBomLine_masterBomId_fkey" FOREIGN KEY ("masterBomId") REFERENCES "MasterBom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MasterBomLine" ADD CONSTRAINT "MasterBomLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MasterBomLine" ADD CONSTRAINT "MasterBomLine_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MasterBomCustomer" ADD CONSTRAINT "MasterBomCustomer_masterBomId_fkey" FOREIGN KEY ("masterBomId") REFERENCES "MasterBom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MasterBomCustomer" ADD CONSTRAINT "MasterBomCustomer_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomDraft" ADD CONSTRAINT "BomDraft_fgItemId_fkey" FOREIGN KEY ("fgItemId") REFERENCES "Item"("id") ON DELETE SET NULL ON UPDATE CASCADE;


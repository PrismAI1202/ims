-- CreateEnum
CREATE TYPE "BuyLineStatus" AS ENUM ('WAITING', 'ORDERED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "BuyRequest" (
    "id" TEXT NOT NULL,
    "requestNumber" TEXT NOT NULL,
    "fgItemId" TEXT,
    "parts" INTEGER,
    "poNumbers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdBy" TEXT,

    CONSTRAINT "BuyRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuyRequestLine" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "neededBy" TIMESTAMP(3),
    "status" "BuyLineStatus" NOT NULL DEFAULT 'WAITING',
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedBy" TEXT,
    "reason" TEXT,
    "poId" TEXT,

    CONSTRAINT "BuyRequestLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BuyRequest_requestNumber_key" ON "BuyRequest"("requestNumber");

-- CreateIndex
CREATE INDEX "BuyRequest_fgItemId_idx" ON "BuyRequest"("fgItemId");

-- CreateIndex
CREATE INDEX "BuyRequestLine_status_itemId_idx" ON "BuyRequestLine"("status", "itemId");

-- AddForeignKey
ALTER TABLE "BuyRequestLine" ADD CONSTRAINT "BuyRequestLine_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "BuyRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyRequestLine" ADD CONSTRAINT "BuyRequestLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyRequestLine" ADD CONSTRAINT "BuyRequestLine_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- The planner asks for items, quantities and dates. Suppliers, prices and supplier orders are the store incharge's.
UPDATE "AccessRole" SET "permissions" = array_remove(array_remove("permissions", 'po.manage'), 'price.buy') WHERE "key" = 'PLANNER';

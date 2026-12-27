-- CreateEnum
CREATE TYPE "CustomerPoStatus" AS ENUM ('DRAFT', 'CONFIRMED');

-- AlterTable
ALTER TABLE "DemandLine" ADD COLUMN     "customerPoId" TEXT;

-- CreateTable
CREATE TABLE "CustomerPo" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "poNumber" TEXT NOT NULL,
    "poDate" DATE NOT NULL,
    "month" DATE NOT NULL,
    "notes" TEXT,
    "status" "CustomerPoStatus" NOT NULL DEFAULT 'DRAFT',
    "draft" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "CustomerPo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerPo_status_idx" ON "CustomerPo"("status");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerPo_customerId_poNumber_key" ON "CustomerPo"("customerId", "poNumber");

-- CreateIndex
CREATE INDEX "DemandLine_customerPoId_idx" ON "DemandLine"("customerPoId");

-- AddForeignKey
ALTER TABLE "DemandLine" ADD CONSTRAINT "DemandLine_customerPoId_fkey" FOREIGN KEY ("customerPoId") REFERENCES "CustomerPo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPo" ADD CONSTRAINT "CustomerPo_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

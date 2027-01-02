-- Receive goods: a delivery is checked by QA at the dock, and the GRN is raised for what passed. Before it, goods were received first and
-- checked in staging. Gate entries made that way are done.

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('OPEN', 'DONE', 'CANCELLED');

-- AlterTable
ALTER TABLE "GateEntry" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedById" TEXT,
ADD COLUMN     "coaUrl" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "dcNumber" TEXT,
ADD COLUMN     "paperUrl" TEXT,
ADD COLUMN     "status" "DeliveryStatus" NOT NULL DEFAULT 'DONE';

-- AlterTable
ALTER TABLE "ReturnToVendor" ADD COLUMN     "sentAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "sentById" TEXT;

-- CreateTable
CREATE TABLE "GateLine" (
    "id" TEXT NOT NULL,
    "gateEntryId" TEXT NOT NULL,
    "poLineId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "dcQty" DECIMAL(14,3),
    "countedQty" DECIMAL(14,3),
    "failedQty" DECIMAL(14,3),
    "supplierLotNo" TEXT,
    "make" TEXT,
    "packs" INTEGER,
    "decision" "QcStatus",
    "remarks" TEXT,
    "coaUrl" TEXT,
    "checks" JSONB,
    "presetId" TEXT,
    "presetName" TEXT,
    "checkedAt" TIMESTAMP(3),
    "checkedById" TEXT,
    "lotId" TEXT,

    CONSTRAINT "GateLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GateLine_lotId_key" ON "GateLine"("lotId");

-- CreateIndex
CREATE INDEX "GateLine_gateEntryId_idx" ON "GateLine"("gateEntryId");

-- CreateIndex
CREATE INDEX "GateLine_poLineId_idx" ON "GateLine"("poLineId");

-- CreateIndex
CREATE INDEX "GateEntry_status_idx" ON "GateEntry"("status");

-- AddForeignKey
ALTER TABLE "GateLine" ADD CONSTRAINT "GateLine_gateEntryId_fkey" FOREIGN KEY ("gateEntryId") REFERENCES "GateEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GateLine" ADD CONSTRAINT "GateLine_poLineId_fkey" FOREIGN KEY ("poLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GateLine" ADD CONSTRAINT "GateLine_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Every return so far left the day it was written.
UPDATE "ReturnToVendor" SET "sentAt" = "createdAt";

-- IQC and returns to the supplier move from Quality to Receive goods (view "grn"). Recording receipts came with that screen before; now it is one of its parts.
UPDATE "AccessRole" SET "permissions" = array_append("permissions", 'grn.create') WHERE 'grn' = ANY("views") AND NOT 'grn.create' = ANY("permissions");
UPDATE "AccessRole" SET "views" = array_prepend('grn', "views")
  WHERE 'quality' = ANY("views") AND NOT 'grn' = ANY("views") AND "permissions" && ARRAY['qc.inspect', 'rtv.manage'];
-- Quality keeps First QC, Final QC and PDI. A role that had it only for IQC or for returns doesn't need it any more.
UPDATE "AccessRole" SET "views" = array_remove("views", 'quality') WHERE 'quality' = ANY("views") AND NOT ("permissions" && ARRAY['scrap.approve', 'pdi.release']) AND NOT "allAccess";

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "acceptedAt" TIMESTAMP(3),
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sentAt" TIMESTAMP(3),
ADD COLUMN     "supplierAck" TEXT;

-- CreateTable
CREATE TABLE "PoAmendment" (
    "id" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewedBy" TEXT,

    CONSTRAINT "PoAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PoAmendment_reviewedAt_idx" ON "PoAmendment"("reviewedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PoAmendment_poId_revision_key" ON "PoAmendment"("poId", "revision");

-- AddForeignKey
ALTER TABLE "PoAmendment" ADD CONSTRAINT "PoAmendment_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

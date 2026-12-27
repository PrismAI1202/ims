-- AlterTable
ALTER TABLE "PlanSlot" ADD COLUMN     "startedAt" TIMESTAMP(3),
ADD COLUMN     "startedById" TEXT;

-- AlterTable
ALTER TABLE "StockBalance" ADD COLUMN     "assembledAt" TIMESTAMP(3),
ADD COLUMN     "assembledById" TEXT,
ADD COLUMN     "assembledQty" DECIMAL(14,3) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ProofOfDelivery" (
    "id" TEXT NOT NULL,
    "poKey" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "number" TEXT,
    "receivedOn" DATE NOT NULL,
    "fileRef" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,

    CONSTRAINT "ProofOfDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_DispatchToProofOfDelivery" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_DispatchToProofOfDelivery_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "ProofOfDelivery_poKey_idx" ON "ProofOfDelivery"("poKey");

-- CreateIndex
CREATE INDEX "_DispatchToProofOfDelivery_B_index" ON "_DispatchToProofOfDelivery"("B");

-- AddForeignKey
ALTER TABLE "ProofOfDelivery" ADD CONSTRAINT "ProofOfDelivery_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_DispatchToProofOfDelivery" ADD CONSTRAINT "_DispatchToProofOfDelivery_A_fkey" FOREIGN KEY ("A") REFERENCES "Dispatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_DispatchToProofOfDelivery" ADD CONSTRAINT "_DispatchToProofOfDelivery_B_fkey" FOREIGN KEY ("B") REFERENCES "ProofOfDelivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Parts already at assembly were in QA's queue before "Assembly finished" existed: they stay there.
UPDATE "StockBalance" b SET "assembledQty" = b."qty" FROM "Location" l WHERE l."id" = b."locationId" AND l."type" = 'ASSEMBLY' AND b."qty" > 0;

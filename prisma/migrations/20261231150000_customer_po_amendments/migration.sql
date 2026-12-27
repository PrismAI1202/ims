-- CreateTable
CREATE TABLE "CustomerPoAmendment" (
    "id" TEXT NOT NULL,
    "customerPoId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "CustomerPoAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerPoAmendment_customerPoId_number_key" ON "CustomerPoAmendment"("customerPoId", "number");

-- AddForeignKey
ALTER TABLE "CustomerPoAmendment" ADD CONSTRAINT "CustomerPoAmendment_customerPoId_fkey" FOREIGN KEY ("customerPoId") REFERENCES "CustomerPo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateEnum
CREATE TYPE "PartRequestStatus" AS ENUM ('PENDING', 'DONE', 'REJECTED');

-- CreateTable
CREATE TABLE "PartRequest" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "status" "PartRequestStatus" NOT NULL DEFAULT 'PENDING',
    "customerPoId" TEXT,
    "requestedById" TEXT,
    "requestedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "reason" TEXT,

    CONSTRAINT "PartRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PartRequest_status_idx" ON "PartRequest"("status");

-- CreateIndex
CREATE INDEX "PartRequest_code_idx" ON "PartRequest"("code");

-- AddForeignKey
ALTER TABLE "PartRequest" ADD CONSTRAINT "PartRequest_customerPoId_fkey" FOREIGN KEY ("customerPoId") REFERENCES "CustomerPo"("id") ON DELETE SET NULL ON UPDATE CASCADE;


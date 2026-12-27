-- CreateTable
CREATE TABLE "PoShortClose" (
    "id" TEXT NOT NULL,
    "poKey" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,

    CONSTRAINT "PoShortClose_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PoShortClose_poKey_idx" ON "PoShortClose"("poKey");


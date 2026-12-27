-- The pre-dispatch check (PDIR): QA checks the lots of a load before its boxes can go on the truck.
CREATE TYPE "PdirStatus" AS ENUM ('PENDING', 'PASSED', 'FAILED');

-- Which customers need it: all automotive ones to start with. A load keeps the setting it was made with, so loads already open go on as before.
ALTER TABLE "Customer" ADD COLUMN "pdirRequired" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Customer" SET "pdirRequired" = true WHERE "segment" = 'AUTOMOTIVE';
ALTER TABLE "Dispatch" ADD COLUMN "pdirRequired" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Pdir" (
  "id" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "dispatchId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Pdir_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Pdir_number_key" ON "Pdir"("number");
CREATE UNIQUE INDEX "Pdir_dispatchId_key" ON "Pdir"("dispatchId");
ALTER TABLE "Pdir" ADD CONSTRAINT "Pdir_dispatchId_fkey" FOREIGN KEY ("dispatchId") REFERENCES "Dispatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PdirLot" (
  "id" TEXT NOT NULL,
  "pdirId" TEXT NOT NULL,
  "lotId" TEXT NOT NULL,
  "qty" INTEGER NOT NULL,
  "status" "PdirStatus" NOT NULL DEFAULT 'PENDING',
  "sampleQty" INTEGER,
  "checks" JSONB,
  "remarks" TEXT,
  "requestedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedById" TEXT,
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "PdirLot_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PdirLot_pdirId_idx" ON "PdirLot"("pdirId");
CREATE INDEX "PdirLot_lotId_idx" ON "PdirLot"("lotId");
CREATE INDEX "PdirLot_status_idx" ON "PdirLot"("status");
ALTER TABLE "PdirLot" ADD CONSTRAINT "PdirLot_pdirId_fkey" FOREIGN KEY ("pdirId") REFERENCES "Pdir"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PdirLot" ADD CONSTRAINT "PdirLot_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "Lot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

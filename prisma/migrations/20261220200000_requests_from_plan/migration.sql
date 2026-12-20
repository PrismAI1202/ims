-- Material requests come from the machine plan: each one names the planned job it is for (additive; older requests have none).
ALTER TABLE "MaterialRequest" ADD COLUMN "planSlotId" TEXT,
ADD COLUMN "fgItemId" TEXT,
ADD COLUMN "parts" INTEGER,
ADD COLUMN "jobQty" INTEGER,
ADD COLUMN "reason" TEXT;

CREATE INDEX "MaterialRequest_planSlotId_idx" ON "MaterialRequest"("planSlotId");

ALTER TABLE "MaterialRequest" ADD CONSTRAINT "MaterialRequest_planSlotId_fkey" FOREIGN KEY ("planSlotId") REFERENCES "PlanSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

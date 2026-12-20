-- Production follows the machine plan: bookings say which planned job they are for, a job can be closed as done or not done,
-- and every change production makes to the plan is kept for the Planner to read.
CREATE TYPE "PlanResult" AS ENUM ('DONE', 'NOT_DONE');

ALTER TABLE "PlanSlot" ADD COLUMN "result" "PlanResult", ADD COLUMN "resultNote" TEXT, ADD COLUMN "closedAt" TIMESTAMP(3), ADD COLUMN "closedById" TEXT;

ALTER TABLE "ProductionBooking" ADD COLUMN "planSlotId" TEXT;
CREATE INDEX "ProductionBooking_planSlotId_idx" ON "ProductionBooking"("planSlotId");
ALTER TABLE "ProductionBooking" ADD CONSTRAINT "ProductionBooking_planSlotId_fkey" FOREIGN KEY ("planSlotId") REFERENCES "PlanSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "PlanChange" (
    "id" TEXT NOT NULL,
    "planSlotId" TEXT,
    "machine" TEXT NOT NULL,
    "part" TEXT NOT NULL,
    "what" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenAt" TIMESTAMP(3),
    CONSTRAINT "PlanChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlanChange_seenAt_createdAt_idx" ON "PlanChange"("seenAt", "createdAt");
ALTER TABLE "PlanChange" ADD CONSTRAINT "PlanChange_planSlotId_fkey" FOREIGN KEY ("planSlotId") REFERENCES "PlanSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

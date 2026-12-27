-- Preventive maintenance of the presses: an interval in days and/or running hours, a checklist, and the PMs done.
ALTER TABLE "Machine" ADD COLUMN "pmEveryDays" INTEGER;
ALTER TABLE "Machine" ADD COLUMN "pmEveryHours" INTEGER;
ALTER TABLE "Machine" ADD COLUMN "pmChecks" TEXT;
ALTER TABLE "Machine" ADD COLUMN "pmSince" TIMESTAMP(3);

CREATE TABLE "MachinePm" (
    "id" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "doneAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "runHours" DECIMAL(10,1) NOT NULL,
    "checks" TEXT NOT NULL,
    "note" TEXT,
    "userId" TEXT,
    CONSTRAINT "MachinePm_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MachinePm_machineId_doneAt_idx" ON "MachinePm"("machineId", "doneAt");
ALTER TABLE "MachinePm" ADD CONSTRAINT "MachinePm_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

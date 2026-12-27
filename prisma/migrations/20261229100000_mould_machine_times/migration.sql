-- Run time of a mould on one machine (seconds per shot and setup minutes), used by the machine plan.
CREATE TABLE "MouldMachine" (
    "id" TEXT NOT NULL,
    "mouldId" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "cycleSec" DECIMAL(9,3) NOT NULL,
    "setupMin" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MouldMachine_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MouldMachine_mouldId_machineId_key" ON "MouldMachine"("mouldId", "machineId");
CREATE INDEX "MouldMachine_machineId_idx" ON "MouldMachine"("machineId");
ALTER TABLE "MouldMachine" ADD CONSTRAINT "MouldMachine_mouldId_fkey" FOREIGN KEY ("mouldId") REFERENCES "Mould"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MouldMachine" ADD CONSTRAINT "MouldMachine_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

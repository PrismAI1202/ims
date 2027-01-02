-- First QC: how many of the passed parts were accepted on deviation, and what was off about them.
ALTER TABLE "QcInspection" ADD COLUMN "deviatedQty" DECIMAL(14,3), ADD COLUMN "deviationNote" TEXT;

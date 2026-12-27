-- Run times are typed as parts per hour and kept as seconds per shot. Six decimals give the typed number back exactly; two or three did not.
ALTER TABLE "Mould" ALTER COLUMN "idealCycleSec" SET DATA TYPE DECIMAL(12,6);
ALTER TABLE "MouldMachine" ALTER COLUMN "cycleSec" SET DATA TYPE DECIMAL(12,6);

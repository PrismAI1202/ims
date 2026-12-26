-- Every QC decision becomes a numbered report with its stage, how many passed and failed, and where the failed ones went.
CREATE TYPE "QcStage" AS ENUM ('IQC', 'FIRST_QC', 'FINAL_QC', 'PDI');
CREATE TYPE "RejectAction" AS ENUM ('RETURN', 'SCRAP', 'REGRIND');

ALTER TABLE "QcInspection"
  ADD COLUMN "stage" "QcStage" NOT NULL DEFAULT 'IQC',
  ADD COLUMN "reportNumber" TEXT,
  ADD COLUMN "passQty" DECIMAL(14,3),
  ADD COLUMN "failQty" DECIMAL(14,3),
  ADD COLUMN "rejectAction" "RejectAction",
  ADD COLUMN "rejectLotId" TEXT;

CREATE UNIQUE INDEX "QcInspection_reportNumber_key" ON "QcInspection"("reportNumber");
CREATE INDEX "QcInspection_stage_inspectedAt_idx" ON "QcInspection"("stage", "inspectedAt");

-- Failed parts can be split between regrind and scrap on one QC report, and a packed box can fail or be opened at PDI.
ALTER TABLE "QcInspection" ADD COLUMN "regrindQty" DECIMAL(14,3), ADD COLUMN "scrapQty" DECIMAL(14,3);
UPDATE "QcInspection" SET
  "regrindQty" = CASE WHEN "rejectAction" = 'REGRIND' THEN "failQty" ELSE 0 END,
  "scrapQty" = CASE WHEN "rejectAction" = 'SCRAP' THEN "failQty" ELSE 0 END
WHERE "stage" <> 'IQC' AND "failQty" IS NOT NULL;
ALTER TYPE "BoxStatus" ADD VALUE 'REJECTED';
ALTER TYPE "BoxStatus" ADD VALUE 'OPENED';

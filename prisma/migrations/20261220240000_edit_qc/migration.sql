-- A QC decision can be taken back and made again. The old report stays, marked with who reopened it and when; "undo" keeps what the
-- decision changed beyond its ledger rows, so it can be put back.
ALTER TABLE "QcInspection" ADD COLUMN "reopenedAt" TIMESTAMP(3), ADD COLUMN "reopenedById" TEXT, ADD COLUMN "undo" JSONB;
ALTER TABLE "ScrapDisposition" ADD COLUMN "reopenedAt" TIMESTAMP(3), ADD COLUMN "reopenedById" TEXT;

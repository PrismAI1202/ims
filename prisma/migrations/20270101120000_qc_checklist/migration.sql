-- First QC and Final QC: what QA ticked or crossed on the checklist, kept with the words it had that day.
ALTER TABLE "QcInspection" ADD COLUMN "checks" JSONB;

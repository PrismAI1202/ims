-- The machine plan goes from one job per machine per day to runs with a start and an end.
ALTER TABLE "Mould" ADD COLUMN "changeMin" INTEGER;

ALTER TABLE "PlanSlot" ADD COLUMN "startAt" TIMESTAMP(3), ADD COLUMN "endAt" TIMESTAMP(3), ADD COLUMN "qty" INTEGER, ADD COLUMN "setupMin" INTEGER NOT NULL DEFAULT 0;

-- Each planned day becomes a run over that whole day at the plant (UTC+5:30), making what the app already counted for it: a day's output at 85%.
UPDATE "PlanSlot" SET "startAt" = "day"::timestamp - INTERVAL '330 minutes', "endAt" = "day"::timestamp - INTERVAL '330 minutes' + INTERVAL '1 day';
UPDATE "PlanSlot" s SET "qty" = FLOOR(m."cavities" * 86400 * 0.85 / m."idealCycleSec")
FROM "Mould" m WHERE m."id" = s."mouldId" AND s."kind" = 'JOB' AND m."idealCycleSec" > 0;

ALTER TABLE "PlanSlot" ALTER COLUMN "startAt" SET NOT NULL, ALTER COLUMN "endAt" SET NOT NULL;
DROP INDEX "PlanSlot_machineId_day_key";
DROP INDEX "PlanSlot_day_idx";
ALTER TABLE "PlanSlot" DROP COLUMN "day";
CREATE INDEX "PlanSlot_machineId_startAt_idx" ON "PlanSlot"("machineId", "startAt");
CREATE INDEX "PlanSlot_endAt_idx" ON "PlanSlot"("endAt");

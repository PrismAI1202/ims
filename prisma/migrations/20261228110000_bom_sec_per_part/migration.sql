-- Seconds to make one part, kept on the BOM: the machine plan's job time is quantity x this, plus the mould change.
ALTER TABLE "Bom" ADD COLUMN "secPerPart" DECIMAL(10,3);
-- Every BOM starts with what its mould gives today: cycle time / cavities.
UPDATE "Bom" b SET "secPerPart" = GREATEST(ROUND(m."idealCycleSec" / m."cavities", 3), 0.001)
FROM "Mould" m WHERE m."id" = b."mouldId" AND m."idealCycleSec" > 0 AND m."cavities" > 0;

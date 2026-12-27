-- Every run on the machine plan gets a number to say it by (RUN-42), so a material request can be tied to the run.
CREATE SEQUENCE "PlanSlot_runNo_seq" AS INTEGER;
ALTER TABLE "PlanSlot" ADD COLUMN "runNo" INTEGER;
UPDATE "PlanSlot" s SET "runNo" = o.n FROM (SELECT "id", row_number() OVER (ORDER BY "startAt", "id") AS n FROM "PlanSlot") o WHERE o."id" = s."id";
SELECT setval('"PlanSlot_runNo_seq"', COALESCE((SELECT max("runNo") FROM "PlanSlot"), 0) + 1, false);
ALTER TABLE "PlanSlot" ALTER COLUMN "runNo" SET DEFAULT nextval('"PlanSlot_runNo_seq"'), ALTER COLUMN "runNo" SET NOT NULL;
ALTER SEQUENCE "PlanSlot_runNo_seq" OWNED BY "PlanSlot"."runNo";
CREATE UNIQUE INDEX "PlanSlot_runNo_key" ON "PlanSlot"("runNo");

-- What each material on a request is for (moulding, assembly, packing), and how much of it is beyond the BOM's need.
ALTER TABLE "MaterialRequestLine" ADD COLUMN "stage" "BomStage", ADD COLUMN "extraQty" DECIMAL(14,3) NOT NULL DEFAULT 0;
UPDATE "MaterialRequestLine" l SET "stage" = b."stage"
FROM "MaterialRequest" r, (SELECT m."fgItemId", x."itemId", min(x."stage") AS "stage" FROM "BomLine" x JOIN "Bom" m ON m."id" = x."bomId" GROUP BY 1, 2) b
WHERE r."id" = l."requestId" AND b."fgItemId" = r."fgItemId" AND b."itemId" = l."itemId";
-- Extra requests had no parts: all of what they asked for was extra.
UPDATE "MaterialRequestLine" l SET "extraQty" = l."qty" FROM "MaterialRequest" r WHERE r."id" = l."requestId" AND r."fgItemId" IS NOT NULL AND r."parts" IS NULL;

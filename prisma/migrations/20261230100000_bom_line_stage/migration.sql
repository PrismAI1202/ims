-- When each BOM material is needed: moulding, assembly or packing. Packaging was always packed, everything else moulded.
CREATE TYPE "BomStage" AS ENUM ('MOULDING', 'ASSEMBLY', 'PACKING');

ALTER TABLE "BomLine" ADD COLUMN "stage" "BomStage" NOT NULL DEFAULT 'MOULDING';

UPDATE "BomLine" SET "stage" = 'PACKING' WHERE "kind" = 'PACKAGING';

-- CreateEnum
CREATE TYPE "StoreKind" AS ENUM ('RM', 'CONSUMABLES', 'PKG', 'REGRIND', 'WIP', 'FG');

-- CreateEnum
CREATE TYPE "ReturnSource" AS ENUM ('FIRST_QC', 'FINAL_QC', 'PDI', 'CUSTOMER', 'RUNNER');

-- AlterEnum
ALTER TYPE "ItemCategory" ADD VALUE 'CONSUMABLE';

-- AlterTable
ALTER TABLE "IssueLine" ADD COLUMN     "slipNumber" TEXT;

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "packSize" DECIMAL(14,3);

-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "store" "StoreKind";

-- AlterTable
ALTER TABLE "Lot" ADD COLUMN     "make" TEXT,
ADD COLUMN     "podRef" TEXT,
ADD COLUMN     "reportRef" TEXT,
ADD COLUMN     "returnForId" TEXT,
ADD COLUMN     "returnReason" TEXT,
ADD COLUMN     "returnSource" "ReturnSource";

-- CreateIndex
CREATE INDEX "IssueLine_slipNumber_idx" ON "IssueLine"("slipNumber");

-- AddForeignKey
ALTER TABLE "Lot" ADD CONSTRAINT "Lot_returnForId_fkey" FOREIGN KEY ("returnForId") REFERENCES "DemandLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ───────── Data: which store each rack belongs to ─────────
-- First by the rack's name (F = FG, G = regrind, P = packaging, W = WIP, C1.. = consumables, anything else RM)...
UPDATE "Location" SET "store" = (CASE
  WHEN "rack" ~ '^F[0-9]*$' THEN 'FG'
  WHEN "rack" ~ '^G[0-9]*$' THEN 'REGRIND'
  WHEN "rack" ~ '^P[0-9]*$' THEN 'PKG'
  WHEN "rack" ~ '^W[0-9]*$' THEN 'WIP'
  WHEN "rack" ~ '^C[0-9]+$' THEN 'CONSUMABLES'
  ELSE 'RM' END)::"StoreKind"
WHERE "type" = 'STORAGE';

-- ...then, where a rack has held stock, by what it mostly held.
WITH held AS (
  SELECT l."rack", i."category"::text AS category, count(*) AS n
  FROM "StockTransaction" t
  JOIN "Location" l ON l."id" = t."locationId"
  JOIN "Lot" o ON o."id" = t."lotId"
  JOIN "Item" i ON i."id" = o."itemId"
  WHERE l."type" = 'STORAGE'
  GROUP BY 1, 2
), top AS (
  SELECT DISTINCT ON ("rack") "rack", category FROM held ORDER BY "rack", n DESC
)
UPDATE "Location" l SET "store" = (CASE top.category
  WHEN 'FG' THEN 'FG' WHEN 'REGRIND' THEN 'REGRIND' WHEN 'PACKAGING' THEN 'PKG' WHEN 'RETURNABLE' THEN 'PKG' ELSE 'RM' END)::"StoreKind"
FROM top WHERE top."rack" = l."rack" AND l."type" = 'STORAGE';

-- A plant that is already set up gets a WIP rack (moulded parts land here) and a consumables rack.
INSERT INTO "Location" ("id", "warehouseId", "code", "rack", "shelf", "bin", "type", "store", "active")
SELECT 'loc_w1_' || s || '_' || b, w."id", 'W1-0' || s || '-0' || b, 'W1', '0' || s, '0' || b, 'STORAGE', 'WIP', true
FROM (SELECT "id" FROM "Warehouse" ORDER BY "code" LIMIT 1) w, generate_series(1, 2) s, generate_series(1, 3) b
WHERE EXISTS (SELECT 1 FROM "Location" WHERE "type" = 'STORAGE')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "Location" ("id", "warehouseId", "code", "rack", "shelf", "bin", "type", "store", "active")
SELECT 'loc_c1_1_' || b, w."id", 'C1-01-0' || b, 'C1', '01', '0' || b, 'STORAGE', 'CONSUMABLES', true
FROM (SELECT "id" FROM "Warehouse" ORDER BY "code" LIMIT 1) w, generate_series(1, 3) b
WHERE EXISTS (SELECT 1 FROM "Location" WHERE "type" = 'STORAGE')
ON CONFLICT ("code") DO NOTHING;

-- Resin comes in 25 kg sacks; an issue rounds up to whole sacks and the rest comes back. Editable per item.
UPDATE "Item" SET "packSize" = 25 WHERE "category" = 'RM_RESIN' AND "packSize" IS NULL;

-- Store Incharge gets its own Home: KPIs, store stock, quick actions (po.approve comes from 20261219100000_po_approval).
UPDATE "AccessRole" SET "home" = ARRAY['store-kpis', 'store-stock', 'store-actions'] WHERE "key" = 'STORE_INCHARGE';

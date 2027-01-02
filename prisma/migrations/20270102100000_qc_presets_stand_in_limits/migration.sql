-- AlterTable
ALTER TABLE "QcInspection" ADD COLUMN     "presetId" TEXT,
ADD COLUMN     "presetName" TEXT;

-- CreateTable
CREATE TABLE "MasterBomAlternate" (
    "id" TEXT NOT NULL,
    "masterBomId" TEXT NOT NULL,
    "forItemId" TEXT NOT NULL,
    "gradeId" TEXT NOT NULL,
    "maxPct" DECIMAL(7,3),

    CONSTRAINT "MasterBomAlternate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QcPreset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stage" "QcStage" NOT NULL,
    "categories" "ItemCategory"[],
    "sampling" JSONB NOT NULL,
    "needsCoa" BOOLEAN NOT NULL DEFAULT false,
    "checks" JSONB NOT NULL,
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "QcPreset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QcPresetItem" (
    "itemId" TEXT NOT NULL,
    "stage" "QcStage" NOT NULL,
    "presetId" TEXT NOT NULL,

    CONSTRAINT "QcPresetItem_pkey" PRIMARY KEY ("itemId","stage")
);

-- CreateIndex
CREATE UNIQUE INDEX "MasterBomAlternate_masterBomId_gradeId_key" ON "MasterBomAlternate"("masterBomId", "gradeId");

-- CreateIndex
CREATE UNIQUE INDEX "QcPreset_name_key" ON "QcPreset"("name");

-- CreateIndex
CREATE INDEX "QcPresetItem_presetId_idx" ON "QcPresetItem"("presetId");

-- AddForeignKey
ALTER TABLE "MasterBomAlternate" ADD CONSTRAINT "MasterBomAlternate_masterBomId_fkey" FOREIGN KEY ("masterBomId") REFERENCES "MasterBom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MasterBomAlternate" ADD CONSTRAINT "MasterBomAlternate_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "EquivalentGrade"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QcPresetItem" ADD CONSTRAINT "QcPresetItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QcPresetItem" ADD CONSTRAINT "QcPresetItem_presetId_fkey" FOREIGN KEY ("presetId") REFERENCES "QcPreset"("id") ON DELETE CASCADE ON UPDATE CASCADE;


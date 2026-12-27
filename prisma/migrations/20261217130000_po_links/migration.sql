-- AlterTable
ALTER TABLE "Lot" ADD COLUMN     "demandLineId" TEXT;

-- AlterTable
ALTER TABLE "PlanSlot" ADD COLUMN     "demandLineId" TEXT;

-- AddForeignKey
ALTER TABLE "Lot" ADD CONSTRAINT "Lot_demandLineId_fkey" FOREIGN KEY ("demandLineId") REFERENCES "DemandLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanSlot" ADD CONSTRAINT "PlanSlot_demandLineId_fkey" FOREIGN KEY ("demandLineId") REFERENCES "DemandLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

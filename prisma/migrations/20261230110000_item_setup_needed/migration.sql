-- Items added from a BOM without stock levels or a supplier price wait for the admin to complete them in Masters.
ALTER TABLE "Item" ADD COLUMN "setupNeeded" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Item" ADD COLUMN "setupNote" TEXT;

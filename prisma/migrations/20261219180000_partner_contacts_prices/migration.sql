-- Customers & suppliers: contact details, and prices that keep their history and change only with an admin's approval.
-- Additive. Prices on file stay in force and become the first point of each history.

ALTER TABLE "Supplier" ADD COLUMN "contactName" TEXT, ADD COLUMN "phone" TEXT, ADD COLUMN "email" TEXT, ADD COLUMN "address" TEXT, ADD COLUMN "gstin" TEXT;
ALTER TABLE "Customer" ADD COLUMN "contactName" TEXT, ADD COLUMN "phone" TEXT, ADD COLUMN "email" TEXT;

-- The price a shipment went out at, so a later price change never alters an old challan.
ALTER TABLE "DispatchLine" ADD COLUMN "unitPrice" DECIMAL(14,4);

CREATE TYPE "PriceSide" AS ENUM ('BUY', 'SELL');
CREATE TYPE "PriceChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

CREATE TABLE "PriceChange" (
    "id" TEXT NOT NULL,
    "side" "PriceSide" NOT NULL,
    "itemId" TEXT NOT NULL,
    "supplierId" TEXT,
    "customerId" TEXT,
    "oldPrice" DECIMAL(14,4),
    "newPrice" DECIMAL(14,4) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "attachment" TEXT,
    "status" "PriceChangeStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestedById" TEXT,
    "requestedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedBy" TEXT,
    "decisionNote" TEXT,
    "appliedAt" TIMESTAMP(3),
    CONSTRAINT "PriceChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PriceChange_itemId_supplierId_idx" ON "PriceChange"("itemId", "supplierId");
CREATE INDEX "PriceChange_itemId_customerId_idx" ON "PriceChange"("itemId", "customerId");
CREATE INDEX "PriceChange_status_effectiveFrom_idx" ON "PriceChange"("status", "effectiveFrom");
ALTER TABLE "PriceChange" ADD CONSTRAINT "PriceChange_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceChange" ADD CONSTRAINT "PriceChange_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceChange" ADD CONSTRAINT "PriceChange_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Today's prices start each history. Earlier supplier prices are read from past POs; earlier selling prices were never kept.
INSERT INTO "PriceChange" ("id", "side", "itemId", "supplierId", "newPrice", "effectiveFrom", "reason", "status", "decidedAt", "appliedAt")
  SELECT 'pc-buy-' || "id", 'BUY', "itemId", "supplierId", "price", CURRENT_DATE, 'Price on file when price history started', 'APPROVED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "PriceMaster";
INSERT INTO "PriceChange" ("id", "side", "itemId", "newPrice", "effectiveFrom", "reason", "status", "decidedAt", "appliedAt")
  SELECT 'pc-sell-' || "id", 'SELL', "id", "unitPrice", CURRENT_DATE, 'Price on file when price history started', 'APPROVED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "Item" WHERE "unitPrice" IS NOT NULL;

-- Shipments already gone keep the price their challan shows today.
UPDATE "DispatchLine" l SET "unitPrice" = i."unitPrice" FROM "Item" i, "Dispatch" d WHERE i."id" = l."itemId" AND d."id" = l."dispatchId" AND d."status" = 'DISPATCHED';

-- Who sees customers: everyone who could open the screen until now. The Store Incharge joins with the supplier side only.
UPDATE "AccessRole" SET "permissions" = "permissions" || ARRAY['customers.view'] WHERE 'partners' = ANY("views") AND NOT ('customers.view' = ANY("permissions"));
UPDATE "AccessRole" SET "views" = "views" || ARRAY['partners'] WHERE "key" = 'STORE_INCHARGE' AND NOT ('partners' = ANY("views"));
-- Who asks for a price change, and who approves it.
UPDATE "AccessRole" SET "permissions" = "permissions" || ARRAY['price.buy'] WHERE "key" IN ('STORE_INCHARGE', 'PLANNER') AND NOT ('price.buy' = ANY("permissions"));
UPDATE "AccessRole" SET "permissions" = "permissions" || ARRAY['price.sell'] WHERE "key" = 'PLANNER' AND NOT ('price.sell' = ANY("permissions"));
UPDATE "AccessRole" SET "permissions" = "permissions" || ARRAY['price.approve'] WHERE "key" = 'ADMIN' AND NOT ('price.approve' = ANY("permissions"));

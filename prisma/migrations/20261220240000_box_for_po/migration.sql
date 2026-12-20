-- A finished-goods box is for a customer PO. One with no PO is "For stock": kept for a later order.
ALTER TABLE "FgBox" ADD COLUMN "demandLineId" TEXT;
CREATE INDEX "FgBox_demandLineId_idx" ON "FgBox"("demandLineId");
ALTER TABLE "FgBox" ADD CONSTRAINT "FgBox_demandLineId_fkey" FOREIGN KEY ("demandLineId") REFERENCES "DemandLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Boxes already in stock go to the customer's open orders for the part, due first, as dispatch would have used them: released boxes
-- before those waiting for final inspection, held ones last, older first. What no order needs stays "For stock".
WITH need AS (
  SELECT "id", "customerId", "fgItemId",
    SUM("qty" - "shippedQty") OVER w - ("qty" - "shippedQty") AS "from", SUM("qty" - "shippedQty") OVER w AS "to"
  FROM "DemandLine" WHERE "type" IN ('FIRM', 'SPOT') AND "qty" > "shippedQty"
  WINDOW w AS (PARTITION BY "customerId", "fgItemId" ORDER BY "dueDate", "createdAt", "id")
), have AS (
  SELECT b."id", b."customerId", l."itemId",
    SUM(b."qty") OVER (PARTITION BY b."customerId", l."itemId"
      ORDER BY CASE l."pdiStatus" WHEN 'HOLD' THEN 2 WHEN 'PENDING' THEN 1 ELSE 0 END, b."producedDate", b."id") - b."qty" AS "start"
  FROM "FgBox" b JOIN "Lot" l ON l."id" = b."lotId" WHERE b."status" = 'IN_STOCK' AND b."demandLineId" IS NULL
)
UPDATE "FgBox" b SET "demandLineId" = need."id"
FROM have JOIN need ON need."customerId" = have."customerId" AND need."fgItemId" = have."itemId" AND have."start" >= need."from" AND have."start" < need."to"
WHERE b."id" = have."id";

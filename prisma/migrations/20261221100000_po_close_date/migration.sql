-- A customer PO has a close date (everything is due by it) instead of a delivery month. POs already here close on the last day of
-- their month, or on their last firm delivery if that is later.
ALTER TABLE "CustomerPo" RENAME COLUMN "month" TO "closeDate";
UPDATE "CustomerPo" p SET "closeDate" = GREATEST(
  (p."closeDate" + INTERVAL '1 month' - INTERVAL '1 day')::date,
  (SELECT MAX(d."dueDate")::date FROM "DemandLine" d WHERE d."customerPoId" = p."id" AND d."type" <> 'FORECAST')
);

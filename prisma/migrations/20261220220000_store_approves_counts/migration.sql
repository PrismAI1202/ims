-- The Store Incharge can approve stock counts (until now only the Admin could).
UPDATE "AccessRole" SET "permissions" = array_append("permissions", 'stock.adjust')
WHERE "key" = 'STORE_INCHARGE' AND 'stock' = ANY("views") AND NOT ('stock.adjust' = ANY("permissions"));

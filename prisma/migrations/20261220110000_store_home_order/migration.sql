-- Store Incharge Home: KPIs, then quick actions, then the stock cards (the design's order). Only a role still on the old default changes.
UPDATE "AccessRole" SET "home" = ARRAY['store-kpis', 'store-actions', 'store-stock']
WHERE "key" = 'STORE_INCHARGE' AND "home" = ARRAY['store-kpis', 'store-stock', 'store-actions'];

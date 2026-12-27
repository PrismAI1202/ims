-- First-off left the Quality screen: its permissions go, and so does the screen for a role that had nothing else in it.
UPDATE "AccessRole" SET "permissions" = array_remove(array_remove("permissions", 'firstoff.request'), 'firstoff.approve')
WHERE "permissions" && ARRAY['firstoff.request', 'firstoff.approve'];
UPDATE "AccessRole" SET "views" = array_remove("views", 'quality')
WHERE NOT "allAccess" AND 'quality' = ANY("views") AND NOT ("permissions" && ARRAY['qc.inspect', 'scrap.approve', 'pdi.release', 'rtv.manage']);

-- QA's Home: KPIs, quick actions, deep dive. Only a role still on the old default changes.
UPDATE "AccessRole" SET "home" = ARRAY['quality-kpis', 'quality-actions', 'quality-deepdive']
WHERE "key" = 'QA_INSPECTOR' AND "home" = ARRAY['qc-queue', 'needs-you'];

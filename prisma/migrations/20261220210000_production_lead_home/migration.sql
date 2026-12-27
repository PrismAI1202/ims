-- The production lead's My work: today's tiles, every machine now and next, then quick actions. A list an admin has changed is left alone.
UPDATE "AccessRole" SET "home" = ARRAY['lead-kpis', 'lead-machines', 'lead-actions'] WHERE "key" = 'PRODUCTION_LEAD' AND "home" = ARRAY['my-machines', 'needs-you', 'quick-actions'];

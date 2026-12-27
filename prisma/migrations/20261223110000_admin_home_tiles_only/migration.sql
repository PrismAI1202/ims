-- The admin's My work is today's tiles and quick actions only: approvals are red tiles there, and stock health is the store's.
-- A list an admin has changed is left alone.
UPDATE "AccessRole" SET "home" = ARRAY['admin-kpis', 'admin-actions'] WHERE "key" = 'ADMIN' AND "home" IN (ARRAY['admin-kpis', 'admin-actions', 'approvals', 'stock-health'], ARRAY['plant-overview', 'approvals', 'needs-you', 'stock-health']);

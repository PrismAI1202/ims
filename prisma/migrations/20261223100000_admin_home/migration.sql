-- The admin's My work in the other roles' style: today's tiles (inbox and plant), the same screens as action cards, approvals, stock health.
-- A list an admin has changed is left alone.
UPDATE "AccessRole" SET "home" = ARRAY['admin-kpis', 'admin-actions', 'approvals', 'stock-health'] WHERE "key" = 'ADMIN' AND "home" = ARRAY['plant-overview', 'approvals', 'needs-you', 'stock-health'];

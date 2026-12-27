-- Admin can do everything on every screen (log downtime, raise POs, plan, dispatch, …), including actions added later.
-- The stored lists stay, for a plant that takes full access off again under Settings.
UPDATE "AccessRole" SET "allAccess" = true, "description" = 'Plant head and system owner: every screen and action, set-up, users and roles, exceptions and KPIs.' WHERE "key" = 'ADMIN';

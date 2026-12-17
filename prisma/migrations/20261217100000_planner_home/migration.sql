-- Planner's Home becomes "My work" (six key actions) followed by the task inbox; Stock health leaves it.
UPDATE "AccessRole" SET "home" = ARRAY['planner-actions', 'needs-you'] WHERE "key" = 'PLANNER';

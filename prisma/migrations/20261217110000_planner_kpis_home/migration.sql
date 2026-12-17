-- Planner's Home: "Today" (daily KPIs; red tiles are what needs the planner, in place of the Needs you list), then "Quick actions".
UPDATE "AccessRole" SET "home" = ARRAY['planner-kpis', 'planner-actions'] WHERE "key" = 'PLANNER';

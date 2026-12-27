-- The OEE the planner allows for on one job; empty = the plant's planning OEE (AppSetting planOeePct, default 85).
ALTER TABLE "PlanSlot" ADD COLUMN "oeePct" INTEGER;

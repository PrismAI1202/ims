-- A job the planner makes for stock: its parts are not given to open orders by themselves.
ALTER TABLE "PlanSlot" ADD COLUMN "forStock" BOOLEAN NOT NULL DEFAULT false;

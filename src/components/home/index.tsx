import type { HomeWidgetKey } from "@/lib/home-widgets";
import { AdminActions } from "./admin-actions";
import { AdminKpis } from "./admin-kpis";
import { Approvals } from "./approvals";
import { LeadActions } from "./lead-actions";
import { LeadKpis } from "./lead-kpis";
import { LeadMachines } from "./lead-machines";
import { MyMachines } from "./my-machines";
import { NeedsYou } from "./needs-you";
import { PlannerActions } from "./planner-actions";
import { PlannerKpis } from "./planner-kpis";
import { PlantOverview } from "./plant-overview";
import { QcQueue } from "./qc-queue";
import { QualityActions } from "./quality-actions";
import { QualityDeepDive } from "./quality-deepdive";
import { QualityKpis } from "./quality-kpis";
import { QuickActions } from "./quick-actions";
import { StockHealth } from "./stock-health";
import { StoreActions } from "./store-actions";
import { StoreKpis } from "./store-kpis";
import { StoreStock } from "./store-stock";
import { TodaysShipments } from "./todays-shipments";
import type { HomeProps } from "./types";

export const WIDGET_COMPONENTS: Record<HomeWidgetKey, (p: HomeProps) => React.ReactNode | Promise<React.ReactNode>> = {
  "planner-kpis": PlannerKpis,
  "planner-actions": PlannerActions,
  "needs-you": NeedsYou,
  "stock-health": StockHealth,
  "quick-actions": QuickActions,
  "my-machines": MyMachines,
  "todays-shipments": TodaysShipments,
  "qc-queue": QcQueue,
  "plant-overview": PlantOverview,
  approvals: Approvals,
  "store-kpis": StoreKpis,
  "store-stock": StoreStock,
  "store-actions": StoreActions,
  "lead-kpis": LeadKpis,
  "lead-machines": LeadMachines,
  "lead-actions": LeadActions,
  "quality-kpis": QualityKpis,
  "quality-actions": QualityActions,
  "quality-deepdive": QualityDeepDive,
  "admin-kpis": AdminKpis,
  "admin-actions": AdminActions,
};

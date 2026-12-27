import type { Permission } from "@/server/auth/permissions";
import type { ViewKey } from "./views";

// The blocks a role's Home page is built from. A role lists the ones it wants, in order (Settings · Roles & access);
// a block only shows when the role also has the screen or permission it draws on.

export type HomeWidgetKey =
  | "planner-kpis" | "planner-actions" | "needs-you" | "stock-health" | "quick-actions"
  | "my-machines" | "todays-shipments" | "qc-queue" | "plant-overview" | "approvals"
  | "store-kpis" | "store-stock" | "store-actions"
  | "lead-kpis" | "lead-machines" | "lead-actions"
  | "quality-kpis" | "quality-actions" | "quality-deepdive"
  | "admin-kpis" | "admin-actions";

export interface HomeWidgetDef {
  key: HomeWidgetKey;
  name: string;
  what: string;
  view?: ViewKey;
  perm?: Permission;
}

export const HOME_WIDGETS: HomeWidgetDef[] = [
  { key: "planner-kpis", name: "Today (Planner KPIs)", what: "Overdue deliveries, due this week, material shortages, late POs, items to buy and every machine's load; red tiles are what needs you. Use it in place of Needs you", view: "mrp" },
  { key: "planner-actions", name: "Quick actions (Planner)", what: "The planner's key actions: customer PO, MRP, month planning, plan, close order. Replaces the screen buttons" },
  { key: "store-kpis", name: "To do (Store)", what: "Every slip to issue, order to receive, lot to store and item to order, most urgent first, each with its button; then raw material against its levels and what staging holds. Use it in place of Needs you", view: "stock" },
  { key: "store-stock", name: "Store stock (7 days)", what: "FG, WIP and RM cards: what the store has against the next 7 days of customer POs and machine plan, with what is coming in light grey", view: "stock" },
  { key: "store-actions", name: "Quick actions (Store)", what: "Materials to order, approve POs, count & store, send for assembly, send to FG. Replaces the screen buttons", view: "stock" },
  { key: "lead-kpis", name: "Today (Production KPIs)", what: "Material to ask for, machines behind the plan, moulds to service, jobs short of material and good parts today. Use it in place of Needs you", view: "production" },
  { key: "lead-machines", name: "Machines now and next", what: "Each machine's running job against the plan, the next job, and whether its material was asked for", view: "production" },
  { key: "lead-actions", name: "Quick actions (Production)", what: "Ask for material, book production, log a stop, pack, moulds. Replaces the screen buttons", view: "production" },
  { key: "quality-kpis", name: "Today (Quality KPIs)", what: "What waits at IQC, First QC, Final QC and PDI, with the share that failed each in 30 days. Use it in place of Needs you", view: "quality" },
  { key: "quality-actions", name: "Quick actions (Quality)", what: "Perform QC, and check supplier defects, moulding failures and assembly failures. Replaces the screen buttons", view: "quality" },
  { key: "quality-deepdive", name: "Deep dive (Quality)", what: "Defects by supplier, by product and by customer over 90 days; a row opens what is behind it", view: "quality", perm: "qc.inspect" },
  { key: "admin-kpis", name: "Today (Admin KPIs)", what: "Red tiles for what the admin decides (prices, PO price notes, BOMs asked for, counts to approve), OEE and the top stop, then required from store, pending for moulding, blocked by QA and ready for dispatch, each opening the screen that unblocks it, then OEE and the top stop, then what is worth a look. Use it in place of Plant overview and Needs you", view: "metrics" },
  { key: "admin-actions", name: "Quick actions (Admin)", what: "Every screen of the role as an action card, with what it is for. Replaces the screen buttons" },
  { key: "needs-you", name: "Needs you", what: "The role's task inbox: work waiting at each hand-over" },
  { key: "plant-overview", name: "Plant overview", what: "OEE today, top downtime reason and open exceptions", view: "metrics" },
  { key: "approvals", name: "Approvals", what: "Price changes and stock counts waiting for a decision" },
  { key: "qc-queue", name: "QC queue", what: "What waits at IQC, First QC, Final QC and PDI", view: "quality" },
  { key: "my-machines", name: "My machines", what: "Each machine's mould, plan, last booking, open downtime and material", view: "production" },
  { key: "todays-shipments", name: "Shipments, next 7 days", what: "What is due to customers in 7 days, and how much of it is packed", view: "orders", perm: "dispatch.manage" },
  { key: "stock-health", name: "Stock health", what: "Red / yellow / green items, with PO and QC status on each", perm: "reorder.view" },
  { key: "quick-actions", name: "Quick actions", what: "Shortcuts to the role's main screens" },
];

export const HOME_WIDGET_KEYS = HOME_WIDGETS.map((w) => w.key);
export const isHomeWidget = (k: string): k is HomeWidgetKey => HOME_WIDGET_KEYS.includes(k as HomeWidgetKey);
export const homeWidget = (k: string) => HOME_WIDGETS.find((w) => w.key === k);

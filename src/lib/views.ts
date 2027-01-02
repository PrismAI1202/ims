import type { Permission } from "@/server/auth/permissions";

// Every screen a role can be given, in menu order. A role's `views` decide what appears in its menus and which pages
// it may open; its `permissions` decide what it may do there. Ticking a view also grants `requires`, the permission
// the page cannot work without; `actions` are optional extras an admin can grant alongside it. A view with `levels`
// is granted as a ladder instead (Settings shows one toggle): each level adds to the one before it.
// Home, Account and Sync centre are open to every signed-in user and are not listed here.

export type ViewKey =
  | "orders" | "metrics"
  | "masters" | "settings" | "partners" | "bom" | "demand"
  | "mrp" | "grn" | "quality"
  | "stock" | "requests" | "scan" | "production" | "fg" | "planning" | "maintenance"
  | "trace";

export interface ViewDef {
  key: ViewKey;
  href: string;
  name: string;
  what: string;
  group: ViewGroup;
  bar: string;
  requires?: Permission;
  actions?: Permission[];
  levels?: AccessLevel[];
  tabs?: HubTab[];
  /** For a hub: the line shown above its ticks in Settings (default: "A hub: each tab below is granted on its own."). */
  hubNote?: string;
  /** Every role has it, whatever is ticked (Traceability: everyone follows the status of a lot, box or order). */
  everyone?: boolean;
}

/**
 * A screen that is a hub of tabs (Quality, Finished goods) or of parts of one flow (Material requests). Each row is one permission that opens a tab: a role sees a tab when it holds the
 * permission, and the hub drops out of a role's menu when it holds none. Two rows may open the same tab (First-off:
 * request and approve are different jobs on one tab).
 */
export interface HubTab { tab: string; label: string; what: string; permission: Permission }

/** The tabs of a hub that these permissions open, in the hub's order, each once. */
export function hubTabs(v: ViewDef, permissions: readonly string[]): string[] {
  return [...new Set((v.tabs ?? []).filter((t) => permissions.includes(t.permission)).map((t) => t.tab))];
}

/** One rung of a view's access ladder. `permissions` is everything that rung grants, including the rungs below it. */
export interface AccessLevel { label: string; permissions: Permission[] }

/** Every optional permission a view offers, whether as separate extras or as rungs of its ladder. */
export const viewActions = (v: ViewDef): Permission[] => [...(v.actions ?? []), ...(v.levels ?? []).flatMap((l) => l.permissions), ...(v.tabs ?? []).map((t) => t.permission)];

/** The highest rung whose permissions are not all already given by the rung below, i.e. the one the permissions reach. */
export function levelOf(v: ViewDef, permissions: readonly string[]): number {
  const levels = v.levels ?? [];
  let at = 0;
  levels.forEach((l, i) => {
    const added = l.permissions.filter((p) => !(levels[i - 1]?.permissions ?? []).includes(p));
    if (i > 0 && added.some((p) => permissions.includes(p))) at = i;
  });
  return at;
}

export const levelPermissions = (v: ViewDef, level: number): Permission[] => v.levels?.[Math.min(Math.max(level, 0), (v.levels?.length ?? 1) - 1)]?.permissions ?? [];

export type ViewGroup = "OVERVIEW" | "SET UP" | "BUY & RECEIVE" | "STORE & SHOP FLOOR" | "QUALITY" | "SHIP" | "TRACE & REPORTS";
export const VIEW_GROUPS: ViewGroup[] = ["OVERVIEW", "SET UP", "BUY & RECEIVE", "STORE & SHOP FLOOR", "QUALITY", "SHIP", "TRACE & REPORTS"];

export const VIEWS: ViewDef[] = [
  { key: "orders", href: "/orders", name: "Orders", what: "Supplier POs, dispatches and customer orders in one filterable list; raise POs and pick lists", group: "OVERVIEW", bar: "#1D4ED8", actions: ["po.manage", "po.approve", "dispatch.manage"] },
  { key: "metrics", href: "/metrics", name: "Metrics", what: "OEE, downtime, rejects, regrind and maintenance KPIs", group: "OVERVIEW", bar: "#1E7A46" },

  { key: "masters", href: "/masters", name: "Materials", what: "Parts and materials: stock levels, supplier prices, stock rules", group: "SET UP", bar: "#0F5C5C", requires: "masters.manage" },
  { key: "settings", href: "/settings", name: "Settings · Roles & users", what: "Roles and what each can see and do, plus the people in each role: add users, reset passwords", group: "SET UP", bar: "#0F5C5C", requires: "users.manage" },
  { key: "partners", href: "/partners", name: "Customers & suppliers", what: "Who supplies what, how fast they deliver and what they charge; what each customer buys, is owed and pays", group: "SET UP", bar: "#1D4ED8",
    actions: ["customers.view", "price.buy", "price.sell", "price.approve"], levels: [
    { label: "View", permissions: [] },
    { label: "Edit list", permissions: ["partners.manage"] },
  ] },
  { key: "bom", href: "/bom", name: "BOMs", what: "Blend ratios and inserts per part. Open a BOM for its planned-versus-actual use and the alternate grades of its materials", group: "SET UP", bar: "#C2410C", actions: ["bom.manage", "equivalents.manage", "reports.view"] },
  { key: "demand", href: "/demand", name: "Customer demand", what: "What each customer ordered and when it is due; upload demand and forecast", group: "SET UP", bar: "#4B5563", requires: "mrp.plan" },

  { key: "mrp", href: "/mrp", name: "Materials to buy", what: "What to buy and make for customer orders, and what was asked for", group: "BUY & RECEIVE", bar: "#4B5563", requires: "mrp.plan" },
  { key: "grn", href: "/receive", name: "Receive goods", what: "What suppliers deliver: the truck's arrival, QA's check at the dock (IQC), the GRN, and what goes back", group: "BUY & RECEIVE", bar: "#C2410C",
    hubNote: "One screen shared by the store and QA: tick the steps this role does. On the others they can look, but not change anything.", tabs: [
    { tab: "receive", label: "Arrival and GRN", what: "Record the truck against its PO, and raise the GRN once QA is done (stores)", permission: "grn.create" },
    { tab: "check", label: "IQC", what: "Check every lot at the dock, and lots waiting in staging: accept, accept on deviation, or reject (QA)", permission: "qc.inspect" },
    { tab: "return", label: "Return to supplier", what: "Send rejected goods back with a debit note (stores)", permission: "rtv.manage" },
  ] },

  { key: "requests", href: "/issue-desk", name: "Issue desk", what: "MR slips from the shop floor, issued FIFO from every store on one issue slip, and what comes back checked in", group: "STORE & SHOP FLOOR", bar: "#1E7A46",
    hubNote: "One flow with different owners: tick the steps this role takes part in. The screen shows only those steps.", tabs: [
    { tab: "request", label: "Ask for material", what: "Ask the store for what the jobs on the machine plan need, under Production · Material requests", permission: "request.create" },
    { tab: "issue", label: "Issue FIFO to machines", what: "Issue MR slips FIFO, with supplier and make on the slip (stores)", permission: "stock.issue" },
    { tab: "return", label: "Return unused material", what: "Check what is left of an issue slip back into its store (stores)", permission: "material.return" },
  ] },
  { key: "stock", href: "/stock", name: "Stores", what: "Stock and bins, put-away, bin-to-bin transfer, and stock counts", actions: ["stock.count", "stock.adjust"], group: "STORE & SHOP FLOOR", bar: "#1E7A46", levels: [
    { label: "View", permissions: [] },
    { label: "Move stock", permissions: ["stock.transfer"] },
    { label: "Edit layout", permissions: ["stock.transfer", "bins.manage"] },
  ] },
  { key: "scan", href: "/scan", name: "Offline scanner", what: "Scan to issue, transfer or load with no signal; reached from the steps that scan, never from the menu", group: "STORE & SHOP FLOOR", bar: "#15171A" },
  { key: "production", href: "/production", name: "Production", what: "The planned jobs: ask for their material, book production, log stops", group: "STORE & SHOP FLOOR", bar: "#6B4FB0", requires: "production.book", actions: ["downtime.log"] },
  { key: "fg", href: "/fg", name: "Finished goods", what: "Which customer POs to pack next, what waits for QA, and every box with its label; the returnable crate ledger", group: "STORE & SHOP FLOOR", bar: "#6B4FB0", tabs: [
    { tab: "pack", label: "Pack & label", what: "Pack good parts into customer boxes and print the labels", permission: "fg.pack" },
    { tab: "crates", label: "Crates", what: "Returnable crates and trolleys issued to and returned by customers", permission: "crates.manage" },
  ] },
  { key: "planning", href: "/planning", name: "Planning", what: "Which job runs on which machine, and when", group: "STORE & SHOP FLOOR", bar: "#4B5563", actions: ["plan.manage"] },
  { key: "maintenance", href: "/maintenance", name: "Moulds & Machines", what: "Machines and moulds: shot life, PM, repairs, MTBF / MTTR; add, edit and remove them", group: "STORE & SHOP FLOOR", bar: "#7A4E14", actions: ["maintenance.manage", "equipment.manage"] },

  { key: "quality", href: "/quality", name: "Quality", what: "The checks of what we make: First QC, Final QC and PDI, each with its QC reports, and the check before loading. Everyone with this screen sees all of them, and decides only where given below", group: "QUALITY", bar: "#1D4ED8", tabs: [
    { tab: "firstqc", label: "First QC", what: "Pass moulded parts to the store, and send failed ones to regrind or scrap", permission: "scrap.approve" },
    { tab: "finalqc", label: "Final QC", what: "Check parts back from assembly", permission: "pdi.release" },
    { tab: "pdi", label: "PDI", what: "Release finished goods, so they can be packed and sent", permission: "pdi.release" },
    { tab: "pdir", label: "Check before loading (PDIR)", what: "Check a sample of each lot on a load before it goes on the truck", permission: "pdi.release" },
  ] },

  { key: "trace", href: "/trace", name: "Traceability", what: "Back and forward trace of any box or lot", group: "TRACE & REPORTS", bar: "#1D4ED8", everyone: true },
];

export const VIEW_KEYS = VIEWS.map((v) => v.key);
export const viewDef = (key: string) => VIEWS.find((v) => v.key === key);
export const isViewKey = (key: string): key is ViewKey => VIEW_KEYS.includes(key as ViewKey);

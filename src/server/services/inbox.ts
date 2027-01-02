import { assemblyRuns, assemblyToDo } from "./assembly-parts";
import { releaseWork } from "./release";
import { draftsToFinish, gradesToApprove } from "./work-counts";
import { needsPod, podPos } from "./pod";
import { requestsToIssue } from "./issue-desk";
import { qualityHref } from "@/lib/quality-tabs";
import { storeByKind, storeOfCategory, type StoreKind } from "@/lib/stores";
import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { can, canView, type Permission } from "@/server/auth/permissions";
import type { ViewKey } from "@/lib/views";
import { toOrderCount } from "./buy-requests";
import { consumableRows } from "./consumables";
import { itemsToComplete } from "./masters";
import { machinesDueForPm, mouldRows } from "./maintenance";
import { planJobs } from "./planning";
import { pendingCounts } from "./quality";
import { dockToReceive } from "./receiving";
import { pdirWaiting } from "./pdir";
import { rejectedLots } from "./rtv";
import { stockByItem, supplyByItem } from "./stock";
import { needsPo } from "./supply-steps";

type Db = PrismaClient;

// The Home "Needs you" inbox (IMS scope review, "a home page per role"). Each task is the hand-over from the previous
// step: a GRN leaves a lot for QC, QC approval leaves a lot to put away, a request leaves an issue, and so on.
// A user sees a task when their role has the screen where it is done, so custom roles get the right tasks too.

export interface InboxTask {
  key: string; title: string; sub: string; href: string; count: number;
  kind: "act" | "watch"; // act: work waiting on you; watch: worth a look, nothing is blocked
}

interface Ctx { userId: string; now: Date }

interface TaskDef extends Omit<InboxTask, "count"> {
  view: ViewKey;
  perm?: Permission;
  count: (db: Db, ctx: Ctx) => Promise<number>;
  /** Where the work is now, when that depends on the data (the store holding the lots); `href` otherwise. */
  link?: (db: Db) => Promise<string>;
}

const WEEK = 7 * 86_400_000;
const OPEN_REQUEST = { status: { in: ["OPEN", "PARTIAL"] as ("OPEN" | "PARTIAL")[] } };

const TASKS: TaskDef[] = [
  {
    key: "gate", view: "grn", perm: "grn.create", kind: "act", href: "/receive?show=dock", title: "GRNs to raise", sub: "QA has checked everything on these deliveries",
    count: (db) => dockToReceive(db),
  },
  {
    key: "po-amendments", view: "settings", perm: "users.manage", kind: "act", href: "/orders?dir=buy&po=amended",
    title: "Supplier PO changes to review", sub: "Changed after the supplier accepted, or raised at a different price; open each and mark it seen",
    count: (db) => db.purchaseOrder.count({ where: { amendments: { some: { reviewedAt: null } } } }),
  },
  {
    key: "prices", view: "partners", perm: "price.approve", kind: "act", href: "/partners/prices", title: "Price changes to approve", sub: "Supplier and customer prices; the old price stays until you decide",
    count: (db) => db.priceChange.count({ where: { status: "PENDING" } }),
  },
  ...(["BUY", "SELL"] as const).map((side): TaskDef => ({
    key: `prices-rejected-${side.toLowerCase()}`, view: "partners", perm: side === "BUY" ? "price.buy" : "price.sell", kind: "watch", href: "/partners/prices",
    title: side === "BUY" ? "Your supplier prices rejected this week" : "Your customer prices rejected this week", sub: "The admin's reason is on each",
    count: (db, { userId, now }) => db.priceChange.count({ where: { side, status: "REJECTED", requestedById: userId, decidedAt: { gte: new Date(now.getTime() - WEEK) } } }),
  })),
  {
    key: "items-setup", view: "masters", perm: "masters.manage", kind: "act", href: "/masters?setup=1", title: "New items to complete",
    sub: "Added from a BOM without stock levels or a supplier price; filling these in takes each off the list",
    count: (db) => itemsToComplete(db),
  },
  {
    key: "part-requests", view: "bom", perm: "bom.manage", kind: "act", href: "/bom", title: "Products that need a BOM", sub: "A customer PO waits for each; the planner asked",
    count: (db) => db.partRequest.count({ where: { status: "PENDING" } }),
  },
  {
    key: "drafts-ready", view: "demand", perm: "mrp.plan", kind: "act", href: "/demand", title: "Draft customer POs to go on with", sub: "The admin has answered about the BOM they waited for",
    count: (db) => draftsToFinish(db),
  },
  {
    key: "to-order", view: "mrp", perm: "po.manage", kind: "act", href: "/mrp?tab=asked", title: "Requested by planner",
    sub: "Asked for by the planner; choose the supplier and raise the order",
    count: (db) => toOrderCount(db),
  },
  {
    key: "po-approve", view: "orders", perm: "po.approve", kind: "act", href: "/purchase/approvals", title: "Supplier orders to approve",
    sub: "Asked for by the planner; they go to the supplier once approved",
    count: (db) => db.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }),
  },
  {
    key: "receive", view: "grn", perm: "grn.create", kind: "watch", href: "/receive", title: "POs to receive", sub: "Released or part-received supplier POs",
    count: (db) => db.purchaseOrder.count({ where: { status: { in: ["APPROVED", "PARTIAL"] } } }),
  },
  {
    key: "demand-due", view: "demand", kind: "watch", href: "/demand", title: "Customer demand due this week", sub: "Firm and spot lines due in the next 7 days",
    count: async (db, { now }) => (await db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { gte: now, lte: new Date(now.getTime() + WEEK) } }, select: { qty: true, shippedQty: true },
    })).filter((d) => d.shippedQty < d.qty).length,
  },
  {
    key: "to-buy", view: "mrp", kind: "act", href: "/mrp", title: "Items to buy", sub: "At or below reorder point even after open POs and QC",
    count: async (db) => {
      const [rows, supply] = await Promise.all([stockByItem(db), supplyByItem(db)]);
      return rows.filter((r) => needsPo(r, supply.get(r.itemId) ?? { openPoQty: 0, toPutAway: 0 })).length;
    },
  },
  {
    key: "to-plan", view: "planning", perm: "plan.manage", kind: "act", href: "/planning", title: "Parts to plan on a machine", sub: "Ordered, and not covered by stock or the machine plan",
    count: async (db, { now }) => (await planJobs(db, now)).jobs.length,
  },
  {
    key: "plan-changes", view: "planning", perm: "plan.manage", kind: "act", href: "/planning", title: "Plan changes from production", sub: "Jobs moved, changed or not done, with the reason",
    count: (db) => db.planChange.count({ where: { seenAt: null } }),
  },
  {
    key: "qc", view: "grn", perm: "qc.inspect", kind: "act", href: "/receive", title: "Lots waiting for IQC", sub: "At the dock, or held in staging",
    count: async (db) => (await pendingCounts(db)).IQC,
  },
  {
    key: "putaway", view: "stock", perm: "stock.transfer", kind: "act", href: "/stock?store=rm&view=staging", title: "Lots to count and store", sub: "QC-approved, still in staging",
    count: (db) => db.stockBalance.count({ where: { qty: { gt: 0 }, location: { type: "STAGING" }, lot: { qcStatus: { in: ["APPROVED", "DEVIATED"] } } } }),
    // The staging section of the store that holds the most of them (QA passed them; counting and binning is that store's).
    link: async (db) => {
      const rows = await db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STAGING" }, lot: { qcStatus: { in: ["APPROVED", "DEVIATED"] } } }, select: { lot: { select: { item: { select: { category: true } } } } } });
      const by = new Map<StoreKind, number>();
      for (const r of rows) { const k = storeOfCategory(r.lot.item.category); by.set(k, (by.get(k) ?? 0) + 1); }
      const top = [...by].sort((a, b) => b[1] - a[1])[0];
      return top ? `/stock?store=${storeByKind(top[0]).key}&view=staging` : "/stock?store=rm&view=staging";
    },
  },
  {
    key: "release", view: "stock", perm: "stock.transfer", kind: "act", href: "/stock?store=wip&view=send", title: "Lots to move on from WIP", sub: "To assembly, to FG for orders, or back from assembly",
    count: async (db) => (await releaseWork(db)).total,
  },
  {
    key: "consumables-count", view: "stock", perm: "stock.count", kind: "act", href: "/stock?store=consumables&view=count", title: "Consumables to count today", sub: "The day-end count; what is missing was used",
    count: async (db, { now }) => (await consumableRows(db, now)).filter((c) => !c.countedToday).length,
  },
  {
    key: "consumables-restock", view: "stock", perm: "po.manage", kind: "act", href: "/stock?store=consumables&view=restock", title: "Consumables to restock", sub: "Running low for how fast they are used",
    count: async (db, { now }) => (await consumableRows(db, now)).filter((c) => c.order > 0).length,
  },
  {
    key: "issue", view: "requests", perm: "stock.issue", kind: "act", href: "/issue-desk", title: "MR slips to issue", sub: "Asked for by the shop floor, with stock to give",
    count: async (db) => (await requestsToIssue(db)).length,
  },
  {
    key: "my-requests", view: "requests", perm: "request.create", kind: "watch", href: "/requests#all-requests", title: "Your MR slips not yet issued", sub: "Waiting on stores",
    count: (db, { userId }) => db.materialRequest.count({ where: { ...OPEN_REQUEST, requestedById: userId } }),
  },
  {
    key: "rtv", view: "grn", perm: "rtv.manage", kind: "act", href: "/receive?tab=returns", title: "Rejected goods to send back", sub: "In staging with no debit note, or in the reject area",
    count: async (db) => (await rejectedLots(db)).length + (await db.returnToVendor.count({ where: { sentAt: null } })),
  },
  {
    key: "pdi", view: "quality", perm: "pdi.release", kind: "act", href: qualityHref("pdi"), title: "FG lots waiting for PDI", sub: "They can't be packed or sent until released",
    count: async (db) => (await pendingCounts(db)).PDI,
  },
  {
    key: "pdir", view: "quality", perm: "pdi.release", kind: "act", href: qualityHref("pdir"), title: "Lots to check before loading", sub: "Picked for a truck, which can't load them until you pass them",
    count: (db) => pdirWaiting(db),
  },
  {
    key: "pod", view: "orders", perm: "dispatch.manage", kind: "act", href: "/orders/close", title: "Orders waiting for proof of delivery", sub: "Upload the copy the customer signed to close the order",
    count: async (db) => (await podPos(db)).filter(needsPod).length,
  },
  {
    key: "assembling", view: "production", perm: "production.book", kind: "act", href: "/production?view=assembly", title: "Lots at assembly to finish", sub: "Say when they are assembled, or ask the store for the parts they need",
    count: async (db) => assemblyToDo(await assemblyRuns(db)),
  },
  {
    key: "assembly", view: "quality", perm: "pdi.release", kind: "act", href: qualityHref("finalqc"), title: "Assembled parts waiting for Final QC", sub: "Good ones go back to the store, failed ones to regrind or scrap",
    count: async (db) => (await pendingCounts(db)).FINAL_QC,
  },
  {
    key: "counting", view: "stock", perm: "stock.count", kind: "act", href: "/stock?view=bins", title: "Count sheets in progress", sub: "Opened but not finished",
    count: (db) => db.stockCount.count({ where: { status: "OPEN" } }),
  },
  {
    key: "adjustments", view: "stock", perm: "stock.adjust", kind: "act", href: "/stock?view=bins", title: "Older stock counts to confirm", sub: "Sent for approval before; confirm or drop them",
    count: (db) => db.stockCount.count({ where: { status: "SUBMITTED" } }),
  },
  {
    key: "scrap", view: "quality", perm: "scrap.approve", kind: "act", href: qualityHref("firstqc"), title: "Moulded parts waiting for First QC", sub: "Booked lots to pass, and press rejects to regrind or scrap",
    count: async (db) => (await pendingCounts(db)).FIRST_QC,
  },
  {
    key: "grades", view: "bom", perm: "qc.inspect", kind: "act", href: "/bom/groups?show=waiting", title: "Alternate grades to approve", sub: "Waiting for QA",
    count: (db) => gradesToApprove(db),
  },
  {
    key: "pm", view: "maintenance", kind: "act", href: "/maintenance", title: "Moulds due for PM", sub: "Due soon or overdue by shot count",
    count: async (db) => (await mouldRows(db)).filter((m) => m.state !== "OK").length,
  },
  {
    key: "machine-pm", view: "maintenance", kind: "act", href: "/maintenance?tab=machines&show=due", title: "Machines due for PM", sub: "Due soon or overdue by days or running hours",
    count: (db, { now }) => machinesDueForPm(db, now),
  },
  {
    key: "loading", view: "orders", perm: "dispatch.manage", kind: "act", href: "/orders?kind=dispatch&state=active", title: "Dispatches still loading", sub: "Pick list open, not yet completed",
    count: (db) => db.dispatch.count({ where: { status: "LOADING" } }),
  },
  {
    key: "fg-ready", view: "orders", perm: "dispatch.manage", kind: "watch", href: "/orders?kind=dispatch&state=active", title: "FG boxes ready to ship", sub: "Packed, labelled and released by QA",
    count: (db) => db.fgBox.count({ where: { status: "IN_STOCK", lot: { pdiStatus: { notIn: ["PENDING", "HOLD"] } } } }),
  },
  {
    key: "deviations", view: "grn", kind: "watch", href: "/receive?tab=reports", title: "QC deviations this week", sub: "Lots passed on deviation",
    count: (db, { now }) => db.qcInspection.count({ where: { stage: "IQC", decision: "DEVIATED", reopenedAt: null, inspectedAt: { gte: new Date(now.getTime() - WEEK) } } }),
  },
];

type Who = { views: readonly string[]; permissions: readonly string[] };

/** The task kinds a user's role covers, before counting. */
export function tasksFor(user: Who): string[] {
  return TASKS.filter((t) => canView(user, t.view) && (!t.perm || can(user, t.perm))).map((t) => t.key);
}

/** The user's inbox: only tasks with something in them, work waiting on them first. */
export async function inbox(user: Who & { id: string }, db: Db = defaultDb, now = new Date()): Promise<InboxTask[]> {
  const keys = new Set(tasksFor(user));
  const defs = TASKS.filter((t) => keys.has(t.key));
  const counts = await Promise.all(defs.map((t) => t.count(db, { userId: user.id, now })));
  const links = await Promise.all(defs.map((t, i) => (t.link && counts[i] > 0 ? t.link(db) : t.href)));
  return defs
    .map(({ key, title, sub, kind }, i) => ({ key, title, sub, href: links[i], kind, count: counts[i] }))
    .filter((t) => t.count > 0)
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "act" ? -1 : 1));
}

import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { can, canView, mayCloseOrders } from "@/server/auth/permissions";
import { storeWork, type StoreWork } from "@/lib/store-shelf";
import { STORES, type StoreKind } from "@/lib/stores";
import type { ViewKey } from "@/lib/views";
import { toOrderCount } from "./buy-requests";
import { bomsToFinish } from "./bom-drafts";
import { consumableRows } from "./consumables";
import { requestsToIssue } from "./issue-desk";
import { QUALITY_TABS, qualityTabs, TAB_STAGE, type QualityTab } from "@/lib/quality-tabs";
import { canAsk } from "@/lib/ask-plan";
import { dispatchBoard } from "@/lib/dispatch-board";
import type { JobState } from "@/lib/job-materials";
import { assemblyRuns, assemblyToDo } from "./assembly-parts";
import { draftPos } from "./customer-po";
import { fgOverview, type FgOverview } from "./fg-view";
import { jobMaterials, loadPlan } from "./job-materials";
import { productionPlan } from "./job-run";
import { machinesDueForPm, mouldRows } from "./maintenance";
import { itemsToComplete } from "./masters";
import { planJobs } from "./planning";
import { needsPod, podPos } from "./pod";
import { releaseWork } from "./release";
import { toBuyCount } from "./mrp";
import { latePoCount } from "./orders";
import { partnersToComplete } from "./partners";
import { pdirWaiting } from "./pdir";
import { poTracker } from "./po-tracker";
import { lotsToSendBack, pendingCounts } from "./quality";
import { dockToCheck, dockToReceive } from "./receiving";
import { storeShelves, type Shelf } from "./store-shelf";

type Db = PrismaClient;
type Who = { views: readonly string[]; permissions: readonly string[] };

// The red numbers in the menu and in the left panels: how much waits on a screen that this user can do something about. The Stores number is the
// sum of its stores, and each store's is what its line in the left panel says, so the three never disagree.

/** What waits in each store, from its shelves. Only who counts consumables is told to count them. `toMove`: what Release says has to move on from WIP. */
export async function workOfStores(shelves: Record<StoreKind, Shelf>, user: Who, db: Db = defaultDb, toMove?: number): Promise<Record<StoreKind, StoreWork>> {
  const [toCount, move] = await Promise.all([can(user, "stock.count") ? consumableRows(db).then((rows) => rows.filter((c) => !c.countedToday).length) : 0, toMove ?? releaseWork(db).then((r) => r.total)]);
  return Object.fromEntries(STORES.map((s) => [s.kind, storeWork(s, shelves[s.kind], s.kind === "CONSUMABLES" ? { toCount } : s.kind === "WIP" ? { toMove: move } : {})])) as Record<StoreKind, StoreWork>;
}

/** What waits at each check on the Quality screen for this user. */
export async function workOfQuality(user: Who, db: Db = defaultDb): Promise<Record<QualityTab, number>> {
  const mine = qualityTabs(user.permissions), [pending, toLoad] = await Promise.all([pendingCounts(db), pdirWaiting(db)]);
  const at = (t: QualityTab) => (t === "pdir" ? toLoad : pending[TAB_STAGE[t]]);
  return Object.fromEntries(QUALITY_TABS.map((t) => [t, mine.includes(t) ? at(t) : 0])) as Record<QualityTab, number>;
}

/**
 * What waits on Receive goods for this user, by its parts. Deliveries: lots to check at the dock for QA, GRNs to raise for the store. Checks:
 * lots in staging QA has to decide. Returns: rejected lots still in stock, and goods in the reject area, for whoever sends them back.
 */
export async function workOfReceiving(user: Who, db: Db = defaultDb): Promise<Record<"deliveries" | "checks" | "returns", number>> {
  const inspects = can(user, "qc.inspect"), receives = can(user, "grn.create"), sends = can(user, "rtv.manage");
  const [pending, dock, trucks, grns, back, held] = await Promise.all([
    inspects ? pendingCounts(db) : null, inspects ? dockToCheck(db) : 0,
    inspects ? db.gateEntry.count({ where: { status: "OPEN", lines: { some: { decision: null } } } }) : 0, receives ? dockToReceive(db) : 0, sends ? lotsToSendBack(inspects, db) : 0, sends ? db.returnToVendor.count({ where: { sentAt: null } }) : 0,
  ]);
  return { deliveries: trucks + grns, checks: pending ? pending.IQC - dock : 0, returns: back + held };
}

export interface OrdersWork { toApprove: number; late: number; overdue: number; atRisk: number; loading: number; toClose: number }
/**
 * What needs somebody on Orders. In: orders to approve, and supplier POs past their expected date, for whoever buys or plans.
 * Out: customer POs overdue or at risk (the same states the list shows), for whoever plans or sends them; for dispatch, loads still being
 * loaded and orders sent without a proof of delivery.
 */
export async function workOfOrders(user: Who, db: Db = defaultDb): Promise<OrdersWork> {
  const buys = can(user, "po.manage"), approves = can(user, "po.approve");
  const sends = can(user, "dispatch.manage");
  const [toApprove, late, out, loading, toClose] = await Promise.all([
    approves ? db.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }) : 0,
    buys || approves || can(user, "mrp.plan") ? latePoCount(db) : 0,
    mayCloseOrders(user) ? poTracker({ filter: "open" }, db).then((t) => t.counts) : null,
    sends ? db.dispatch.count({ where: { status: "LOADING" } }) : 0, sends ? podPos(db).then((p) => p.filter(needsPod).length) : 0,
  ]);
  return { toApprove, late, overdue: out?.overdue ?? 0, atRisk: out?.["at-risk"] ?? 0, loading, toClose };
}

export interface ProductionWork { ask: number; jobs: number; assembly: number }
/** What waits for production: jobs with material to ask for, jobs behind, not started or never answered, and lots at assembly to finish or ask parts for. `loaded` saves reading the plan twice. */
export async function workOfProduction(user: Who, db: Db = defaultDb, loaded?: { plan?: Awaited<ReturnType<typeof loadPlan>>; jobs?: { state: JobState }[] }): Promise<ProductionWork> {
  const asks = canView(user, "requests") && can(user, "request.create"), books = canView(user, "production") && can(user, "production.book");
  const plan = loaded?.plan ?? (books || (asks && !loaded?.jobs) ? await loadPlan(db) : undefined);
  const [jobs, line, runs] = await Promise.all([asks ? loaded?.jobs ?? jobMaterials(plan!, db).then((m) => m.jobs) : [], books ? productionPlan("today", db, new Date(), plan) : null, books ? assemblyRuns(db) : []]);
  return { ask: jobs.filter(canAsk).length, jobs: line ? line.unanswered + line.late : 0, assembly: assemblyToDo(runs) };
}

/** Finished goods: orders that can be packed now, for whoever packs, and customers with something ready to load, for whoever sends. */
export async function workOfFg(user: Who, db: Db = defaultDb, loaded?: FgOverview): Promise<{ pack: number; load: number }> {
  const packs = can(user, "fg.pack"), sends = can(user, "dispatch.manage") && canView(user, "orders");
  if (!packs && !sends) return { pack: 0, load: 0 };
  const { orders, today } = loaded ?? await fgOverview(db);
  return { pack: packs ? orders.filter((o) => o.state === "pack").length : 0, load: sends ? dispatchBoard(orders, today).filter((c) => c.readyParts > 0).length : 0 };
}

/** PM due soon or overdue: moulds by shots, machines by days or hours. */
export async function workOfMaintenance(user: Who, db: Db = defaultDb): Promise<{ moulds: number; machines: number }> {
  if (!can(user, "maintenance.manage") && !can(user, "equipment.manage")) return { moulds: 0, machines: 0 };
  const [moulds, machines] = await Promise.all([mouldRows(db), machinesDueForPm(db)]);
  return { moulds: moulds.filter((m) => m.state !== "OK").length, machines };
}
const sum = (o: object) => Object.values(o).reduce((a: number, x) => a + Number(x), 0);

/** Alternate grades QA has to approve. */
export const gradesToApprove = (db: Db = defaultDb) => db.equivalentGrade.count({ where: { status: "PENDING_QA" } });
/** Draft customer POs the admin has answered about, to go on with. */
export const draftsToFinish = async (db: Db = defaultDb) => (await draftPos(db)).filter((d) => d.rejected.length > 0 || (d.asked && d.ready)).length;

/** The numbers for the menu. A screen the user can't act on has none. Slow on a large plant: the menu asks for it after the page is up. */
export async function workCounts(user: Who, db: Db = defaultDb): Promise<Partial<Record<ViewKey, number>>> {
  const when = async (ok: boolean, count: () => Promise<number>) => (ok ? count() : 0);
  const [stock, requests, orders, quality, mrp, bom, masters, partners, production, fg, maintenance, planning, demand, grn] = await Promise.all([
    when(canView(user, "stock") && can(user, "stock.transfer"), async () => Object.values(await workOfStores(await storeShelves(db), user, db)).reduce((a, w) => a + w.total, 0)),
    when(canView(user, "requests") && can(user, "stock.issue"), async () => (await requestsToIssue(db)).length),
    when(canView(user, "orders"), async () => sum(await workOfOrders(user, db))),
    when(canView(user, "quality"), async () => sum(await workOfQuality(user, db))),
    when(canView(user, "mrp"), async () => { const [suggested, asked] = await Promise.all([toBuyCount(db), can(user, "po.manage") ? toOrderCount(db) : 0]); return suggested + asked; }), // as its left panel
    when(canView(user, "bom"), async () => (can(user, "bom.manage") ? (await bomsToFinish(db)).count : 0) + (can(user, "qc.inspect") ? await gradesToApprove(db) : 0)),
    when(canView(user, "masters") && can(user, "masters.manage"), () => itemsToComplete(db)),
    when(canView(user, "partners"), async () => {
      const [n, prices] = await Promise.all([can(user, "partners.manage") ? partnersToComplete(db) : { suppliers: 0, customers: 0 }, can(user, "price.approve") ? db.priceChange.count({ where: { status: "PENDING" } }) : 0]);
      return n.suppliers + (can(user, "customers.view") ? n.customers : 0) + prices;
    }),
    when(canView(user, "production"), async () => sum(await workOfProduction(user, db))),
    when(canView(user, "fg"), async () => sum(await workOfFg(user, db))),
    when(canView(user, "maintenance"), async () => sum(await workOfMaintenance(user, db))),
    when(canView(user, "planning") && can(user, "plan.manage"), async () => { const [plan, changes] = await Promise.all([planJobs(db), db.planChange.count({ where: { seenAt: null } })]); return plan.jobs.length + changes; }),
    when(canView(user, "demand") && can(user, "mrp.plan"), () => draftsToFinish(db)),
    when(canView(user, "grn"), async () => sum(await workOfReceiving(user, db))),
  ]);
  return { stock, requests, orders, quality, mrp, bom, masters, partners, production, fg, maintenance, planning, demand, grn };
}

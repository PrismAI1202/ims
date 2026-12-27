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
import { itemsToComplete } from "./masters";
import { toBuyCount } from "./mrp";
import { latePoCount } from "./orders";
import { partnersToComplete } from "./partners";
import { pdirWaiting } from "./pdir";
import { poTracker } from "./po-tracker";
import { lotsToSendBack, pendingCounts } from "./quality";
import { storeShelves, type Shelf } from "./store-shelf";

type Db = PrismaClient;
type Who = { views: readonly string[]; permissions: readonly string[] };

// The red numbers in the menu and in the left panels: how much waits on a screen that this user can do something about. The Stores number is the
// sum of its stores, and each store's is what its line in the left panel says, so the three never disagree.

/** What waits in each store, from its shelves. Only who counts consumables is told to count them. */
export async function workOfStores(shelves: Record<StoreKind, Shelf>, user: Who, db: Db = defaultDb): Promise<Record<StoreKind, StoreWork>> {
  const toCount = can(user, "stock.count") ? (await consumableRows(db)).filter((c) => !c.countedToday).length : 0;
  return Object.fromEntries(STORES.map((s) => [s.kind, storeWork(s, shelves[s.kind], s.kind === "CONSUMABLES" ? toCount : 0)])) as Record<StoreKind, StoreWork>;
}

/** What waits at each check for this user: QA's checks, and at IQC the rejected lots whoever returns them has to send back. No row counts twice. */
export async function workOfQuality(user: Who, db: Db = defaultDb): Promise<Record<QualityTab, number>> {
  const inspects = can(user, "qc.inspect"), sends = can(user, "rtv.manage"), mine = qualityTabs(user.permissions);
  const [pending, toLoad, back] = await Promise.all([pendingCounts(db), pdirWaiting(db), sends ? lotsToSendBack(inspects, db) : 0]);
  const at = (t: QualityTab) => (t === "pdir" ? toLoad : t === "inward" ? (inspects ? pending.IQC : 0) + back : pending[TAB_STAGE[t]]);
  return Object.fromEntries(QUALITY_TABS.map((t) => [t, mine.includes(t) ? at(t) : 0])) as Record<QualityTab, number>;
}

export interface OrdersWork { toApprove: number; late: number; overdue: number; atRisk: number }
/**
 * What needs somebody on Orders. In: orders to approve, and supplier POs past their expected date, for whoever buys or plans.
 * Out: customer POs overdue or at risk (the same states the list shows), for whoever plans or sends them.
 */
export async function workOfOrders(user: Who, db: Db = defaultDb): Promise<OrdersWork> {
  const buys = can(user, "po.manage"), approves = can(user, "po.approve");
  const [toApprove, late, out] = await Promise.all([
    approves ? db.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }) : 0,
    buys || approves || can(user, "mrp.plan") ? latePoCount(db) : 0,
    mayCloseOrders(user) ? poTracker({ filter: "open" }, db).then((t) => t.counts) : null,
  ]);
  return { toApprove, late, overdue: out?.overdue ?? 0, atRisk: out?.["at-risk"] ?? 0 };
}

/** The numbers for the menu. A screen the user can't act on has none. Slow on a large plant: the menu asks for it after the page is up. */
export async function workCounts(user: Who, db: Db = defaultDb): Promise<Partial<Record<ViewKey, number>>> {
  const when = async (ok: boolean, count: () => Promise<number>) => (ok ? count() : 0);
  const [stock, requests, orders, quality, mrp, bom, masters, partners] = await Promise.all([
    when(canView(user, "stock") && can(user, "stock.transfer"), async () => Object.values(await workOfStores(await storeShelves(db), user, db)).reduce((a, w) => a + w.total, 0)),
    when(canView(user, "requests") && can(user, "stock.issue"), async () => (await requestsToIssue(db)).length),
    when(canView(user, "orders"), async () => Object.values(await workOfOrders(user, db)).reduce((a, x) => a + x, 0)),
    when(canView(user, "quality"), async () => Object.values(await workOfQuality(user, db)).reduce((a, x) => a + x, 0)),
    when(canView(user, "mrp"), async () => { const [suggested, asked] = await Promise.all([toBuyCount(db), can(user, "po.manage") ? toOrderCount(db) : 0]); return suggested + asked; }), // as its left panel
    when(canView(user, "bom") && can(user, "bom.manage"), async () => (await bomsToFinish(db)).count),
    when(canView(user, "masters") && can(user, "masters.manage"), () => itemsToComplete(db)),
    when(canView(user, "partners") && can(user, "partners.manage"), async () => { const n = await partnersToComplete(db); return n.suppliers + (can(user, "customers.view") ? n.customers : 0); }),
  ]);
  return { stock, requests, orders, quality, mrp, bom, masters, partners };
}

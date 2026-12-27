import Link from "next/link";
import { requireView, requirePermission, runAction } from "@/server/auth/guard";
import { DownloadLink } from "@/components/download-link";
import { DomainError } from "@/server/services/inventory";
import { createPosFromPlan, planMrp, SCRAP_PCT, type PlanRow } from "@/server/services/mrp";
import { horizonPresets, nextMonthDays } from "@/lib/horizon";
import { roundUp } from "@/server/services/mrp-engine";
import { consumableRows } from "@/server/services/consumables";
import { onOrderValue, stockPrices } from "@/server/services/stock-price";
import { poRequests } from "@/server/services/po-requests";
import { can as may, canView, seesCosts } from "@/server/auth/permissions";
import { askedRequests, askToBuy, materialsToOrder, orderAsked, rejectAsked, takeBackAsked } from "@/server/services/buy-requests";
import { tellApprovers, tellAsked, tellBuyers, tellPriceOnPo } from "@/server/po-approval-push";
import { askLines, dateField } from "@/server/line-form";
import { MrpWorkspace, type MatRow, type MatTab } from "@/components/mrp-table";
import { TYPE_GROUPS } from "@/lib/item-types";
import { MaterialsToOrder } from "@/components/materials-to-order";
import { RequestLog } from "@/components/request-log";
import { btnCls, btnSecondaryCls, Flash } from "@/components/flash";
import { href } from "@/lib/url";
import { railFolded } from "@/components/rail-frame";
import { Card, headerBtnCls } from "@/components/ui";
import { db } from "@/server/db";
import { count } from "@/server/names";

export const instant = false;

const clamp = (v: string | undefined, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
};
const typeOf = (v: unknown) => (TYPE_GROUPS.some((g) => g.key === v) ? String(v) : "all");
/** What the planner asked for: only for who raises the supplier orders, and where they start. */
const ASKED = "/mrp?tab=asked";
const TABS: MatTab[] = ["asked", "buy", "stock", "consumables", "make", "covered", "requests"];

async function order(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  const waits = !may(user, "po.approve"); // the Store Incharge approves what anyone else asks for
  const horizonDays = clamp(String(formData.get("horizon")), nextMonthDays(new Date()), 7, 365);
  const scrapPct = clamp(String(formData.get("scrap")), SCRAP_PCT, 0, 50);
  const type = typeOf(formData.get("type"));
  const back = `/mrp?horizon=${horizonDays}&scrap=${scrapPct}${type === "all" ? "" : `&type=${type}`}`;
  const by = { id: user.id, name: user.name };
  // Without the right to buy, it is a request: items, quantities and dates. The store incharge chooses the supplier.
  if (!may(user, "po.manage")) {
    return runAction(`${back}&tab=requests`, `Asked the store to buy ${count(askLines(formData).length, "item")}. The store incharge chooses the supplier.`, async () => { tellBuyers(await askToBuy({ lines: askLines(formData) }, by), user); }, back);
  }
  let made: { id: string; poNumber: string }[] = [];
  return runAction(() => `${back}${waits ? "&tab=requests" : ""}`, () => {
    const list = made.map((p) => p.poNumber).join(", ");
    return waits ? `Sent to the store incharge for approval: ${list}.` : `Created ${list}. Find ${made.length === 1 ? "it" : "them"} under Orders.`;
  }, async () => {
    const selections = formData.getAll("item").map(String).map((itemId) => {
      const q = String(formData.get(`qty_${itemId}`) || ""), pr = String(formData.get(`price_${itemId}`) || "");
      return { itemId, qty: q === "" ? undefined : Number(q), price: pr === "" ? undefined : Number(pr), supplierId: String(formData.get(`supplier_${itemId}`) || "") || undefined, expectedDate: dateField(formData.get(`expected_${itemId}`)) };
    });
    if (selections.some((s) => s.qty !== undefined && !Number.isFinite(s.qty))) throw new DomainError("A quantity isn't a number.");
    if (selections.some((s) => s.price !== undefined && !Number.isFinite(s.price))) throw new DomainError("A price isn't a number.");
    made = await createPosFromPlan({
      selections, opts: { horizonDays, scrapPct }, userId: user.id, userName: user.name, needsApproval: waits,
      club: formData.get("club") === "1", expedite: formData.get("expedite") === "1", expediteNote: String(formData.get("expediteNote") || ""),
      priceReason: String(formData.get("priceReason") || "") || undefined,
    });
    if (waits) tellApprovers(made, user);
  }, back);
}

async function takeBack(formData: FormData) {
  "use server";
  const user = await requirePermission("mrp.plan");
  const line = await db.buyRequestLine.findUnique({ where: { id: String(formData.get("line")) }, select: { item: { select: { code: true } } } });
  return runAction("/mrp?tab=requests", `Request to buy ${line?.item.code ?? "this item"} taken back.`, () => takeBackAsked([String(formData.get("line"))], { id: user.id, name: user.name }));
}

async function orderRequested(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage"), needsApproval = !may(user, "po.approve");
  let made: { id: string; poNumber: string }[] = [];
  return runAction(() => href(ASKED, { raised: needsApproval ? undefined : made.map((p) => p.id).join(",") }), () => `${needsApproval ? "Sent for approval" : "Raised"}: ${made.map((p) => p.poNumber).join(", ")}.`, async () => {
    const number = (v: FormDataEntryValue | null, what: string) => { const s = String(v ?? ""), n = Number(s); if (s !== "" && !Number.isFinite(n)) throw new DomainError(`A ${what} isn't a number.`); return s === "" ? undefined : n; };
    const priceReason = String(formData.get("priceReason") || "") || undefined;
    made = await orderAsked({
      selections: formData.getAll("item").map(String).map((itemId) => ({
        itemId, lineIds: String(formData.get(`lines_${itemId}`) || "").split(",").filter(Boolean), supplierId: String(formData.get(`supplier_${itemId}`) || "") || undefined,
        qty: number(formData.get(`qty_${itemId}`), "quantity"), price: number(formData.get(`price_${itemId}`), "price"), expectedDate: dateField(formData.get(`expected_${itemId}`)),
      })),
      needsApproval, expedite: formData.get("expedite") === "1", expediteNote: String(formData.get("expediteNote") || ""), priceReason,
    }, { id: user.id, name: user.name });
    if (needsApproval) tellApprovers(made, user); else tellAsked({ ordered: made.map((p) => p.poNumber) }, user);
    if (priceReason) for (const p of await db.purchaseOrder.findMany({ where: { id: { in: made.map((m) => m.id) }, amendments: { some: { revision: 0 } } }, select: { id: true, poNumber: true } })) tellPriceOnPo(p, priceReason, user);
  }, ASKED);
}

async function rejectRequested(formData: FormData) {
  "use server";
  const user = await requirePermission("po.manage");
  let what = "";
  return runAction(ASKED, () => `Request for ${what} rejected. The planner has been told why.`, async () => {
    const ids = String(formData.get("lines") || "").split(",").filter(Boolean), reason = String(formData.get("reason") ?? "");
    await rejectAsked(ids, reason, { id: user.id, name: user.name });
    const codes = await db.buyRequestLine.findMany({ where: { id: { in: ids } }, select: { item: { select: { code: true } } } });
    what = [...new Set(codes.map((c) => c.item.code))].join(", ");
    tellAsked({ rejected: reason, codes: [...new Set(codes.map((c) => c.item.code))] }, user);
  });
}

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
// A product is made, a raw material is bought. Regrind is neither: it comes from our own rejects, so it only shows under Stock.
const listOf = (r: PlanRow): MatRow["list"] => (r.suggested <= 0 ? "enough" : r.buyable ? "buy" : r.category === "FG" ? "make" : "enough");

export default async function MrpPage({
  searchParams,
}: { searchParams: Promise<{ horizon?: string; scrap?: string; type?: string; tab?: string; open?: string; raised?: string; error?: string; ok?: string }> }) {
  const user = await requireView("mrp");
  const sp = await searchParams;
  const horizonDays = clamp(sp.horizon, nextMonthDays(new Date()), 7, 365);
  const scrapPct = clamp(sp.scrap, SCRAP_PCT, 0, 50);
  const buys = may(user, "po.manage"), costs = seesCosts(user), none = { value: 0, items: 0, orders: 0 };
  const [{ rows, idle }, requests, asks, paid, money, consumables, requested, toApprove] = await Promise.all([planMrp({ horizonDays, scrapPct }), poRequests(), askedRequests(), stockPrices(), onOrderValue(), consumableRows(),
    buys ? materialsToOrder() : [], buys && may(user, "po.approve") ? db.purchaseOrder.count({ where: { status: "PENDING_APPROVAL" } }) : 0]);
  // The orders just raised, until each has gone to its supplier.
  const toSend = buys && sp.raised ? await db.purchaseOrder.findMany({ where: { id: { in: sp.raised.split(",").slice(0, 50) }, status: "APPROVED", sentAt: null }, orderBy: { poNumber: "asc" }, select: { id: true, poNumber: true, supplier: { select: { name: true } } } }) : [];
  const priceOf = (itemId: string) => { const p = costs ? paid.get(itemId) : undefined; return { avg: p?.stock.avg ?? null, worth: p?.stock.value ?? 0, unpriced: p?.stock.unpriced ?? 0, lastPaid: p?.last ?? null }; };

  // Most urgent first: what to buy by its order date, what to make by the day it is needed.
  const urgency = (r: PlanRow) => (r.buyable ? r.orderBy : r.earliestDue)?.getTime() ?? Infinity;
  const list: MatRow[] = [
    ...[...rows].sort((a, b) => urgency(a) - urgency(b) || a.code.localeCompare(b.code)).map((r): MatRow => { const need = roundUp(r.gross, r.uom); return {
      itemId: r.itemId, code: r.code, name: r.name, uom: r.uom, category: r.category, list: listOf(r),
      have: r.onHand, onOrder: r.onOrder, waiting: r.waiting, asked: r.asked, inProduction: r.inProduction, forStock: r.forStock, plannedDays: r.plannedDays, pendingQc: r.pendingQc,
      need, left: r.onHand + r.incoming - need, amount: r.suggested, policy: r.policy,
      safeLevel: Math.max(r.policy === "KANBAN" ? r.minStock : r.reorderPointLevel, r.safetyStock),
      needBy: iso(r.earliestDue), next: r.role === "FG" ? r.demandLines.map((d) => ({ due: iso(d.dueDate)!, qty: d.qty })) : [], options: costs ? r.options : r.options.map((o) => ({ ...o, name: "", price: 0 })), rejected: r.rejected && { reason: r.rejected.reason, by: r.rejected.by }, why: r.why, ...priceOf(r.itemId),
    }; }),
    ...idle.filter((r) => r.category !== "CONSUMABLE").map((r): MatRow => ({
      itemId: r.itemId, code: r.code, name: r.name, uom: r.uom, category: r.category, list: "enough",
      have: r.onHand, onOrder: r.onOrder, waiting: r.waiting, asked: r.asked, inProduction: 0, forStock: 0, plannedDays: 0, pendingQc: r.pendingQc,
      need: 0, left: r.projected, amount: 0, policy: "ROP", safeLevel: 0, needBy: null, next: [], options: [], rejected: null, why: [], ...priceOf(r.itemId),
    })),
  ];
  const toBuy = rows.filter((r) => listOf(r) === "buy"), late = toBuy.filter((r) => r.late).length;
  const items = (n: number) => `${n} item${n === 1 ? "" : "s"}`;
  const headline = toBuy.length === 0 ? "Nothing needs buying right now."
    : `${items(toBuy.length)} to buy. ${late === 0 ? "None are late." : late === toBuy.length ? (late === 1 ? "It is late to order." : `All ${late} are late to order.`) : `${late} ${late === 1 ? "is" : "are"} late to order.`}`;

  const today = new Date().toISOString().slice(0, 10);
  const asked = asks.map((a) => ({ ...a, at: a.at.toISOString(), lines: a.lines.map((l) => ({ ...l, neededBy: iso(l.neededBy), decidedAt: iso(l.decidedAt), po: l.po && { ...l.po, due: iso(l.po.due) } })) }));
  const planner = buys ? {
    items: requested.length, log: <RequestLog rows={asked} />,
    list: (
      <div className="space-y-4">
        {toSend.length > 0 && (
          <Card className="space-y-2.5">
            <p className="text-sm"><strong>Next: send {toSend.length === 1 ? "it" : "them"} to the supplier.</strong> <span className="text-ink-2">Open the order to mark it as sent, and to enter the delivery date once the supplier accepts.</span></p>
            <div className="flex flex-wrap gap-2">{toSend.map((p) => <Link key={p.id} href={`/purchase/${p.id}`} className={toSend.length === 1 ? btnCls : btnSecondaryCls}>Open {p.poNumber}, {p.supplier.name}</Link>)}</div>
          </Card>
        )}
        {toApprove > 0 && <p className="rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm text-warn-ink">{toApprove} supplier order{toApprove === 1 ? "" : "s"} asked for earlier {toApprove === 1 ? "is" : "are"} waiting for your approval. <Link href="/purchase/approvals" className="font-semibold underline">Open {toApprove === 1 ? "it" : "them"}</Link></p>}
        <MaterialsToOrder today={today} needsApproval={!may(user, "po.approve")} order={orderRequested} reject={rejectRequested}
          rows={requested.map((r) => ({ ...r, needBy: iso(r.neededBy), requests: r.requests.map((q) => ({ ...q, neededBy: iso(q.neededBy), at: q.at.toISOString() })) }))} />
      </div>
    ),
  } : null;
  // A link to a period or an item means the suggestions; otherwise whoever buys starts with what the planner asked for.
  const start: MatTab = buys && !sp.open && !sp.horizon ? "asked" : "buy", tab = sp.tab === "enough" ? "stock" : TABS.find((t) => t === sp.tab && (t !== "asked" || buys)) ?? start;

  return (
    <MrpWorkspace planner={planner}
        headline={headline} notice={<Flash error={sp.error} ok={sp.ok} />} folded={await railFolded()}
        download={<span className={headerBtnCls}><DownloadLink href={`/api/v1/export/mrp?format=xlsx&horizon=${horizonDays}&scrap=${scrapPct}`}>Download Excel</DownloadLink></span>}
        rows={list} money={costs ? money : { sent: none, waiting: none }} takeBack={takeBack}
        asks={asked} consumables={consumables} horizonDays={horizonDays} scrapPct={scrapPct} presets={horizonPresets(new Date())} today={today}
        initialTab={tab} initialType={typeOf(sp.type)} initialOpen={rows.some((r) => r.itemId === sp.open) ? sp.open : undefined} action={order}
        requests={requests.map((r) => ({ ...r, value: costs ? r.value : 0, askedAt: r.askedAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null }))}
        can={{
          orders: canView(user, "orders"), planning: canView(user, "planning"), quality: canView(user, "quality"), bom: canView(user, "bom"),
          stock: canView(user, "stock"), masters: canView(user, "masters"), approve: may(user, "po.approve"), order: may(user, "po.manage"), costs,
        }}
    />
  );
}

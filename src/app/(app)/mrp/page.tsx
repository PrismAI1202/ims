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
import { askedRequests, askToBuy, takeBackAsked } from "@/server/services/buy-requests";
import { tellApprovers, tellBuyers } from "@/server/po-approval-push";
import { askLines, dateField } from "@/server/line-form";
import { MrpWorkspace, type MatRow, type MatTab } from "@/components/mrp-table";
import { TYPE_GROUPS } from "@/lib/item-types";
import { Flash } from "@/components/flash";
import { railFolded } from "@/components/rail-frame";
import { headerBtnCls } from "@/components/ui";
import { db } from "@/server/db";
import { count } from "@/server/names";

export const instant = false;

const clamp = (v: string | undefined, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
};
const typeOf = (v: unknown) => (TYPE_GROUPS.some((g) => g.key === v) ? String(v) : "all");
const TABS: MatTab[] = ["buy", "stock", "consumables", "make", "covered", "requests"];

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

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
// A product is made, a raw material is bought. Regrind is neither: it comes from our own rejects, so it only shows under Stock.
const listOf = (r: PlanRow): MatRow["list"] => (r.suggested <= 0 ? "enough" : r.buyable ? "buy" : r.category === "FG" ? "make" : "enough");

export default async function MrpPage({
  searchParams,
}: { searchParams: Promise<{ horizon?: string; scrap?: string; type?: string; tab?: string; open?: string; error?: string; ok?: string }> }) {
  const user = await requireView("mrp");
  const sp = await searchParams;
  const horizonDays = clamp(sp.horizon, nextMonthDays(new Date()), 7, 365);
  const scrapPct = clamp(sp.scrap, SCRAP_PCT, 0, 50);
  const costs = seesCosts(user), none = { value: 0, items: 0, orders: 0 };
  const [{ rows, idle }, requests, asks, paid, money, consumables] = await Promise.all([planMrp({ horizonDays, scrapPct }), poRequests(), askedRequests(), stockPrices(), onOrderValue(), consumableRows()]);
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

  return (
    <MrpWorkspace
        headline={headline} notice={<Flash error={sp.error} ok={sp.ok} />} folded={await railFolded()}
        download={<span className={headerBtnCls}><DownloadLink href={`/api/v1/export/mrp?format=xlsx&horizon=${horizonDays}&scrap=${scrapPct}`}>Download Excel</DownloadLink></span>}
        rows={list} money={costs ? money : { sent: none, waiting: none }} takeBack={takeBack}
        asks={asks.map((a) => ({ ...a, at: a.at.toISOString(), lines: a.lines.map((l) => ({ ...l, neededBy: iso(l.neededBy), decidedAt: iso(l.decidedAt), po: l.po && { ...l.po, due: iso(l.po.due) } })) }))} consumables={consumables} horizonDays={horizonDays} scrapPct={scrapPct} presets={horizonPresets(new Date())} today={new Date().toISOString().slice(0, 10)}
        initialTab={sp.tab === "enough" ? "stock" : TABS.find((t) => t === sp.tab) ?? "buy"} initialType={typeOf(sp.type)} initialOpen={rows.some((r) => r.itemId === sp.open) ? sp.open : undefined} action={order}
        requests={requests.map((r) => ({ ...r, value: costs ? r.value : 0, askedAt: r.askedAt.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null }))}
        can={{
          orders: canView(user, "orders"), planning: canView(user, "planning"), quality: canView(user, "quality"), bom: canView(user, "bom"),
          stock: canView(user, "stock"), masters: canView(user, "masters"), approve: may(user, "po.approve"), order: may(user, "po.manage"), costs,
        }}
    />
  );
}

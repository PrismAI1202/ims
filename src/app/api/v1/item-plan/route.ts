import { nextMonthDays } from "@/lib/horizon";
import { can, canView, seesCosts } from "@/server/auth/permissions";
import { getApiUser } from "@/server/auth/api-auth";
import { DomainError } from "@/server/services/inventory";
import { itemPlan } from "@/server/services/item-plan";

// GET /api/v1/item-plan?item=<id>&horizon=30&scrap=2&qty=<to make> — the item panel on Materials to buy: where it is used, past orders, suppliers.
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  if (!canView(user, "mrp") || !can(user, "mrp.plan")) return Response.json({ error: "You don't have access to that." }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const within = (v: string | null, def: number, min: number, max: number) => { const n = Number(v ?? def); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def; };
  try {
    const plan = await itemPlan(q.get("item") ?? "", { horizonDays: within(q.get("horizon"), nextMonthDays(new Date()), 7, 365), scrapPct: within(q.get("scrap"), 2, 0, 50), qty: within(q.get("qty"), 0, 0, 1e8) });
    if (seesCosts(user)) return Response.json(plan);
    const hide = (o: (typeof plan.orders)[number]) => ({ ...o, price: 0 });
    return Response.json({ ...plan, orders: plan.orders.map(hide), coming: plan.coming.map(hide), suppliers: [], paid: { bought: { qty: 0, avg: null }, purchases: [], series: [] } });
  } catch (e) {
    if (e instanceof DomainError) return Response.json({ error: e.message }, { status: 404 });
    throw e;
  }
}

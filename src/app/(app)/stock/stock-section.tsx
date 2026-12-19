import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { storeOfLocation, type StoreDef } from "@/lib/stores";
import { itemType } from "@/lib/item-types";
import { matches } from "@/lib/url";
import { stockByItem } from "@/server/services/stock";
import { storeHoldings } from "@/server/services/stores";
import { planNeeds } from "@/server/services/store-home";
import { SearchBar } from "@/components/search-bar";
import { Flash } from "@/components/flash";
import { Chips, ScrollArea } from "@/components/ui";
import { LevelTable, PartsTable, type LevelRow, type PartRow } from "@/components/stores-stock-table";
import type { HomeUser } from "@/components/home/types";
import { flagToPlanner } from "./actions";
import { RegrindLots } from "./returns-section";

const DAY = 86_400_000;
const ORDER = ["RED", "YELLOW", "GREEN"] as const;
const LABEL = { RED: "Below min", YELLOW: "Near ROP", GREEN: "Optimal" } as const;

export interface StockSearch { status?: string; cat?: string; q?: string; error?: string; ok?: string }

/**
 * A store's stock. Bought stores (RM, consumables, packaging) item by item against Min / ROP / Max and what today's machine plan
 * leaves; regrind lot by lot; WIP and FG part by part against what customer POs need in the next 7 days.
 */
export async function StockSection({ user, store, sp }: { user: HomeUser; store: StoreDef; sp: StockSearch }) {
  const search = sp.q?.trim() || undefined;
  const base = `/stock?store=${store.key}&view=stock`; // named: a store with lots waiting otherwise opens on Staging
  const scan = { mode: "locate" as const, title: "Scan a lot, box or bin", hint: "A bin label opens that bin; a lot tag or box label opens the bin it is in." };
  const bar = <SearchBar q={search} scan={scan} placeholder={`Search the ${store.name.toLowerCase()}`} keep={{ store: store.key, view: "stock" }} clearHref={base} />;

  if (store.kind === "REGRIND") {
    return <div className="space-y-4"><Flash error={sp.error} ok={sp.ok} />{bar}<RegrindLots user={user} store={store} search={search} /></div>;
  }
  if (store.kind === "WIP" || store.kind === "FG") return <PartsStock user={user} store={store} sp={sp} search={search} bar={bar} />;

  const [rows, balances, needs] = await Promise.all([
    stockByItem(),
    db.stockBalance.findMany({ where: { qty: { gt: 0 }, location: { type: "STORAGE" } }, select: { location: true, lot: { select: { itemId: true } } } }),
    planNeeds(),
  ]);
  const where = new Map<string, Set<string>>();
  for (const b of balances) {
    if (storeOfLocation(b.location) !== store.kind) continue;
    (where.get(b.lot.itemId) ?? where.set(b.lot.itemId, new Set()).get(b.lot.itemId)!).add(b.location.code);
  }
  // Type chips inside the store (RM: resin, masterbatch, BOPs ...), only when it keeps more than one kind.
  const cats = store.categories.filter((c) => rows.some((r) => r.category === c));
  const cat = cats.includes(sp.cat ?? "") ? sp.cat! : "";
  const st = ORDER.find((s) => s === sp.status) ?? "ALL";
  const q = (over: { status?: string; cat?: string }) => {
    const p = new URLSearchParams({ store: store.key, view: "stock" });
    if (search) p.set("q", search);
    const s2 = over.status ?? (st === "ALL" ? "" : st), c2 = over.cat ?? cat;
    if (s2) p.set("status", s2);
    if (c2) p.set("cat", c2);
    return `/stock?${p}`;
  };
  const inStore = rows.filter((r) => store.categories.includes(r.category) && (!cat || r.category === cat) && matches(search, r.code, r.name, r.category));
  const shown: LevelRow[] = inStore.filter((r) => st === "ALL" || r.status === st)
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.code.localeCompare(b.code))
    .map((r) => ({
      itemId: r.itemId, code: r.code, name: r.name, category: r.category, uom: r.uom, onHand: r.onHand, pendingQc: r.pendingQc,
      min: r.minStock, rop: r.reorderPoint, max: r.maxStock, status: r.status,
      afterToday: needs.todayNeed.has(r.itemId) ? r.onHand - needs.todayNeed.get(r.itemId)! : null,
      bins: [...(where.get(r.itemId) ?? [])].sort(),
    }));

  return (
    <div className="space-y-4">
      <Flash error={sp.error} ok={sp.ok} />
      {bar}
      <div className="flex flex-wrap items-center gap-2">
        <Chips chips={[
          { href: q({ status: "" }), label: "All", n: inStore.length, active: st === "ALL" },
          ...ORDER.map((s) => ({ href: q({ status: s }), label: LABEL[s], n: inStore.filter((r) => r.status === s).length, active: st === s })),
        ]} />
        {cats.length > 1 && <Chips chips={[{ href: q({ cat: "" }), label: "Every type", active: !cat }, ...cats.map((c) => ({ href: q({ cat: c }), label: itemType(c).name, active: c === cat }))]} />}
      </div>
      <ScrollArea label={`${store.name} stock`}><LevelTable rows={shown} binHref={`/stock?store=${store.key}&view=bins`} canBuy={canView(user, "orders") && can(user, "po.manage")} regrind={false} /></ScrollArea>
      <p className="text-xs text-ink-3">Lowest first. After today = on hand less what today&apos;s machine plan takes by its BOMs.</p>
    </div>
  );
}

async function PartsStock({ user, store, sp, search, bar }: { user: HomeUser; store: StoreDef; sp: StockSearch; search?: string; bar: React.ReactNode }) {
  const now = new Date();
  const end = new Date(now.getTime() + 7 * DAY);
  const [held, demand] = await Promise.all([
    storeHoldings(store.kind),
    db.demandLine.findMany({
      where: { type: { in: ["FIRM", "SPOT"] }, dueDate: { lt: end } }, orderBy: { dueDate: "asc" },
      select: { fgItemId: true, qty: true, shippedQty: true, customerRef: true, customerPo: { select: { poNumber: true } }, customer: { select: { name: true } } },
    }),
  ]);
  const need = new Map<string, { qty: number; po: string | null; customer: string }>();
  for (const d of demand) {
    const left = d.qty - d.shippedQty;
    if (left <= 0) continue;
    const cur = need.get(d.fgItemId) ?? { qty: 0, po: d.customerPo?.poNumber ?? d.customerRef ?? null, customer: d.customer.name };
    cur.qty += left;
    need.set(d.fgItemId, cur);
  }
  const rows: PartRow[] = held.filter((r) => matches(search, r.code, r.name, ...r.lots.map((l) => l.lotNumber))).map((r) => ({
    itemId: r.itemId, code: r.code, name: r.name, po: need.get(r.itemId)?.po ?? null, customer: need.get(r.itemId)?.customer ?? null,
    onHand: r.qty, need: need.get(r.itemId)?.qty ?? 0, pending: r.lots.filter((l) => l.pdi === "PENDING" || l.pdi === "HOLD").reduce((a, l) => a + l.qty, 0),
    bins: [...new Set(r.lots.flatMap((l) => l.bins))].sort(),
  })).sort((a, b) => (b.need - b.onHand) - (a.need - a.onHand) || a.code.localeCompare(b.code));
  const base = `/stock?store=${store.key}&view=stock`; // named: a store with lots waiting otherwise opens on Staging
  return (
    <div className="space-y-4">
      <Flash error={sp.error} ok={sp.ok} />
      {bar}
      <ScrollArea label={`${store.name} stock`}>
        <PartsTable rows={rows} store={store.kind as "WIP" | "FG"} binHref={`/stock?store=${store.key}&view=bins`} back={base} flag={flagToPlanner}
          can={{ release: can(user, "stock.transfer"), dispatch: canView(user, "orders") && can(user, "dispatch.manage") }} />
      </ScrollArea>
      <p className="text-xs text-ink-3">Shortest first. Need = customer POs due in the next 7 days (overdue included) still to ship.</p>
    </div>
  );
}

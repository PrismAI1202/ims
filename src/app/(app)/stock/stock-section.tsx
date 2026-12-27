import { can, canView } from "@/server/auth/permissions";
import type { StoreDef } from "@/lib/stores";
import { Flash } from "@/components/flash";
import { StoreStock } from "@/components/stores/store-stock";
import { shelves } from "@/components/stores/stores-frame";
import type { HomeUser } from "@/components/home/types";
import { flagToPlanner } from "./actions";

export interface StockSearch { status?: string; cat?: string; q?: string; error?: string; ok?: string }

/** A store's stock, item by item: bought items against orders and their levels, WIP and FG against customer orders, regrind by composition. */
export async function StockSection({ user, store, sp }: { user: HomeUser; store: StoreDef; sp: StockSearch }) {
  const { items } = (await shelves())[store.kind];
  const start = { q: sp.q?.trim() ?? "", status: sp.status ?? "", type: items.some((i) => i.category === sp.cat) ? sp.cat! : "" };
  return (
    <div className="space-y-4">
      <Flash error={sp.error} ok={sp.ok} />
      {/* Keyed by the address: a scan or a link with another search starts afresh. */}
      <StoreStock key={`${store.key}|${start.q}|${start.status}|${start.type}`} store={store.key} items={items} start={start} flag={flagToPlanner}
        can={{
          move: can(user, "stock.transfer"), count: can(user, "stock.count"), buy: canView(user, "orders") && can(user, "po.manage"),
          release: can(user, "stock.transfer"), dispatch: canView(user, "orders") && can(user, "dispatch.manage"), demand: canView(user, "demand"),
        }} />
    </div>
  );
}

import { db } from "@/server/db";
import { requireView } from "@/server/auth/guard";
import { storeByKind, storeDef, storeOfCategory, storeOfLocation, STORES, type StoreDef, type StoreKey, type StoreSection } from "@/lib/stores";
import { stagingFor } from "@/server/services/stores";
import { PageHeader } from "@/components/ui";
import { StoresTabs, storeSections } from "@/components/stores-tabs";
import { DayCountSection, RestockSection } from "./consumables-sections";
import { BinsSection } from "./bins-section";
import { LogSection } from "./log-section";
import { ReturnsSection } from "./returns-section";
import { SendSection } from "./send-section";
import { StagingSection } from "./staging-section";
import { StockSection } from "./stock-section";

export const instant = false;

type Search = {
  store?: string; view?: string; error?: string; ok?: string; status?: string; cat?: string; bin?: string; item?: string; q?: string; edit?: string; new?: string;
};

/** Old links carry no store: a bin opens the store it is in, an item the store it is kept in; otherwise RM. */
async function inferStore(sp: Search): Promise<StoreDef> {
  if (STORES.some((s) => s.key === sp.store)) return storeDef(sp.store);
  if (sp.bin) {
    const loc = await db.location.findFirst({ where: { code: sp.bin } });
    const kind = loc && storeOfLocation(loc);
    if (kind) return storeByKind(kind);
  }
  // A search for an exact item code (a scan, or "See it in Stores") opens that item's store too.
  const code = sp.item ?? sp.q?.trim();
  if (code) {
    const item = await db.item.findUnique({ where: { code }, select: { id: true, category: true } });
    if (item) {
      if (item.category !== "FG") return storeByKind(storeOfCategory(item.category));
      // A part sits in WIP or FG: open the store that holds most of it.
      const at = await db.stockBalance.findMany({ where: { qty: { gt: 0 }, lot: { itemId: item.id } }, select: { qty: true, location: true } });
      const fg = at.filter((b) => storeOfLocation(b.location) === "FG").reduce((a, b) => a + Number(b.qty), 0);
      const wip = at.filter((b) => storeOfLocation(b.location) === "WIP").reduce((a, b) => a + Number(b.qty), 0);
      return storeByKind(fg > wip ? "FG" : "WIP");
    }
  }
  return STORES[0];
}

/**
 * Stores: one tab per store (RM, Consumables, PKG, Regrind, WIP, FG), and in each the store's own work: its stock, the staging
 * backlog to count and store, its bins, and what only that store does (returns in, send to FG / assembly, the FG log). Receiving
 * and issuing keep their own pages (/grn, /requests), reached from the same tabs.
 */
export default async function StockPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireView("stock");
  const sp = await searchParams;
  const store = await inferStore(sp);
  const view = sp.view === "counts" ? "bins" : sp.view; // stock counts are part of the bin map
  const open = storeSections(store.key as StoreKey, user);
  const section: StoreSection = open.includes(view as StoreSection) ? (view as StoreSection) : sp.bin ? "bins" : "stock";
  // The number on Staging: lots QA released, waiting for the store to count and store them.
  const staged = store.sections.includes("staging") ? (await stagingFor(store.kind)).filter((r) => r.qc === "APPROVED" || r.qc === "DEVIATED").length : 0;

  return (
    <div className="space-y-4">
      <PageHeader eyebrow={`STORES · ${store.name.toUpperCase()}`} title="Stores" subtitle={store.what}>
        <StoresTabs store={store.key} section={section} user={user} counts={{ staging: staged }} />
      </PageHeader>
      {section === "stock" && <StockSection user={user} store={store} sp={sp} />}
      {section === "staging" && <StagingSection user={user} store={store} error={sp.error} ok={sp.ok} />}
      {section === "bins" && <BinsSection user={user} store={store} sp={sp} />}
      {section === "returns" && <ReturnsSection user={user} store={store} error={sp.error} ok={sp.ok} open={sp.new === "1"} />}
      {section === "send" && <SendSection user={user} store={store} error={sp.error} ok={sp.ok} />}
      {section === "count" && <DayCountSection user={user} error={sp.error} ok={sp.ok} />}
      {section === "restock" && <RestockSection user={user} error={sp.error} ok={sp.ok} />}
      {section === "log" && <LogSection store={store} q={sp.q?.trim() || undefined} />}
    </div>
  );
}

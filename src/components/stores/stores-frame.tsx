import { cache } from "react";
import Link from "next/link";
import { ArrowRightLeft } from "lucide-react";
import { can, canView } from "@/server/auth/permissions";
import { releaseWork } from "@/server/services/release";
import { storeShelves } from "@/server/services/store-shelf";
import { workOfStores } from "@/server/services/work-counts";
import { storeNote } from "@/lib/store-shelf";
import { SECTION_LABEL, sectionHref, STORES, type StoreDef, type StoreSection } from "@/lib/stores";
import type { HomeUser } from "@/components/home/types";
import { btnCls } from "@/components/flash";
import { cn } from "@/components/ui/cn";
import type { RailItem } from "@/components/side-rail";
import { RailFrame, RailTabs } from "@/components/rail-frame";

/** One read per request: the left panel and the Stock table show the same figures. */
export const shelves = cache(() => storeShelves());
/** What has to move on from WIP, read once: Release and its red number show the same. */
export const wipRelease = cache(() => releaseWork());

/** The sections of a store this user can open: Receive needs the GRN screen, the rest the Stores screen. */
export function storeSections(store: StoreDef, user: { views: readonly string[] }): StoreSection[] {
  return store.sections.filter((s) => user.views.includes(s === "receive" ? "grn" : "stock"));
}

/**
 * Every Stores screen: the stores on the left (a drop-down on a phone), then the open store's name, its main button and one row of
 * headings. Without a store (Receive opened on its own) nothing is picked and `title` names the screen. A user without the Stores
 * screen sees no list of stores.
 */
export async function StoresFrame({ user, store, section, title, action, item, children }: {
  user: HomeUser; store: StoreDef | null; section: StoreSection; title?: string;
  /** The main button, instead of Move stock. */ action?: React.ReactNode;
  /** Carried into Move stock, so it opens on this item. */ item?: string; children: React.ReactNode;
}) {
  const all = canView(user, "stock") ? await shelves() : null;
  const work = all ? await workOfStores(all, user, undefined, (await wipRelease()).total) : null;
  const rail: RailItem[] = all && work ? STORES.map((s) => {
    const shelf = all[s.kind], w = work[s.kind], note = storeNote({ items: shelf.items.length, ...w });
    // Another store opens on the same heading when it has it.
    const to = store && storeSections(s, user).includes(section) ? section : "stock";
    return { key: s.key, label: s.key === "consumables" ? "Cons" : s.label, title: s.title, href: sectionHref(s.key, to), count: shelf.items.length, badge: can(user, "stock.transfer") ? w.total : 0, note: note.text, urgent: note.urgent };
  }) : [];
  const tabs = store ? storeSections(store, user) : [];
  // What waits under each heading of the open store.
  const here = store && work ? work[store.kind] : null, waits: Partial<Record<StoreSection, number>> = here ? { stock: here.attention, staging: here.toStore, count: here.toCount, send: here.toMove } : {};
  const move = store && all && can(user, "stock.transfer")
    ? <Link href={`${sectionHref(store.key, "bins")}&move=1${item ? `&item=${encodeURIComponent(item)}` : ""}`} className={cn(btnCls, "gap-1.5")}><ArrowRightLeft size={16} aria-hidden />Move stock</Link> : null;

  return (
    <RailFrame name="Stores" items={rail} open={store?.key ?? null}>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className={cn("text-2xl font-semibold", store && all && "max-lg:sr-only")}>{store?.name ?? title}</h1>
          {action ?? move}
        </div>
        {tabs.length > 1 && <RailTabs label="Store views" tabs={tabs.map((s) => ({ key: s, label: SECTION_LABEL[s], href: sectionHref(store!.key, s), active: s === section, n: waits[s] }))} />}
      </header>
      {children}
    </RailFrame>
  );
}

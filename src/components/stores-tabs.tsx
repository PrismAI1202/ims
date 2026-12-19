import { SECTION_LABEL, sectionHref, storeDef, STORES, type StoreKey, type StoreSection } from "@/lib/stores";
import { Chips, SegmentedTabs } from "@/components/ui";

type Who = { views: readonly string[] };

/** The sections of a store this user can open: Receive needs the GRN screen, Issue the Material requests screen. */
export function storeSections(store: StoreKey, user: Who): StoreSection[] {
  return storeDef(store).sections.filter((s) =>
    s === "receive" ? user.views.includes("grn") : s === "issue" ? user.views.includes("requests") : user.views.includes("stock"));
}

/**
 * Stores navigation: the six stores on top (RM, Consumables, PKG, Regrind, WIP, FG), and the parts of the open store under them.
 * `counts` puts a number on a section (what is waiting in staging, say).
 */
export function StoresTabs({ store, section, user, counts = {} }: {
  store: StoreKey; section: StoreSection; user: Who; counts?: Partial<Record<StoreSection, number>>;
}) {
  const stockView = user.views.includes("stock");
  const sections = storeSections(store, user);
  return (
    <div className="space-y-2">
      {stockView && (
        // Switching store keeps the section when the other store has it (Staging to Staging), else opens its stock.
        <SegmentedTabs tabs={STORES.map((s) => ({ href: sectionHref(s.key, s.sections.includes(section) ? section : "stock"), label: s.label, active: s.key === store }))} />
      )}
      {sections.length > 1 && (
        <Chips chips={sections.map((s) => ({ href: sectionHref(store, s), label: SECTION_LABEL[s], active: s === section, n: counts[s] || undefined }))} />
      )}
    </div>
  );
}

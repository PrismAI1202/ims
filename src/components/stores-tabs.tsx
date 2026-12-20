import Link from "next/link";
import { SECTION_LABEL, sectionHref, storeDef, STORES, type StoreKey, type StoreKind, type StoreSection } from "@/lib/stores";
import { ViewTabs } from "@/components/ui";
import { cn } from "@/components/ui/cn";

type Who = { views: readonly string[] };

/** The sections of a store this user can open: Receive needs the GRN screen, the rest the Stores screen. */
export function storeSections(store: StoreKey, user: Who): StoreSection[] {
  return storeDef(store).sections.filter((s) => (s === "receive" ? user.views.includes("grn") : user.views.includes("stock")));
}

/** Where a store opens: Staging when something is waiting there, else its stock. */
export function openingSection(store: StoreKey, staged: number): StoreSection {
  const s = storeDef(store);
  return s.sections.includes("staging") && staged > 0 ? "staging" : "stock";
}

/**
 * Stores navigation: the six stores on top (RM, Consumables, PKG, Regrind, WIP, FG), each with what waits in its staging (red for
 * regrind, which has nowhere else to go; amber on the open store; grey elsewhere), and the parts of the open store under them.
 * `staged` per store; `counts` puts a number on a section.
 */
export function StoresTabs({ store, section, user, staged = {}, counts = {} }: {
  store: StoreKey; section: StoreSection; user: Who; staged?: Partial<Record<StoreKind, number>>; counts?: Partial<Record<StoreSection, number>>;
}) {
  const stockView = user.views.includes("stock");
  const sections = storeSections(store, user);
  return (
    <div className="space-y-2">
      {stockView && (
        <nav aria-label="Stores" className="grid grid-cols-3 gap-1 rounded-[10px] bg-surface-sunken p-1 md:grid-cols-6">
          {STORES.map((s) => {
            const active = s.key === store, waiting = staged[s.kind] ?? 0;
            // Switching store keeps the section when the other store has it (Staging to Staging), else opens where it starts.
            const to = s.sections.includes(section) && section !== "stock" ? section : openingSection(s.key, waiting);
            return (
              <Link key={s.key} href={sectionHref(s.key, to)} aria-current={active ? "page" : undefined} title={waiting ? `${waiting} in staging` : undefined}
                className={cn("flex min-h-10 items-center justify-center gap-1.5 rounded-md px-1 text-center text-[13px]", active ? "bg-surface font-semibold text-ink shadow-sm" : "font-medium text-ink-2")}>
                {s.label}
                {waiting > 0 && (
                  <span className={cn("min-w-5 rounded-full px-1.5 font-mono text-[11px] font-bold leading-5",
                    s.kind === "REGRIND" ? "bg-danger text-white" : active ? "bg-warn-bg text-warn-ink" : "bg-line text-ink-2")}>
                    <span className="sr-only">, in staging: </span>{waiting}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      )}
      {sections.length > 1 && (
        <ViewTabs label="Store views" tabs={sections.map((s) => ({ href: sectionHref(store, s), label: SECTION_LABEL[s], active: s === section, n: counts[s] || undefined }))} />
      )}
    </div>
  );
}

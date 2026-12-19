import Link from "next/link";
import { ArrowRightLeft, ClipboardCheck, ListChecks, PackageCheck, Wrench, type LucideIcon } from "lucide-react";
import { can, canView, type Permission } from "@/server/auth/permissions";
import { viewDef, type ViewKey } from "@/lib/views";
import { Eyebrow } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { storeHomeData } from "./store-data";
import type { HomeProps } from "./types";

// The store incharge's key actions, as the Planner's (same card): approve the supplier orders the planner asks for, count and store what QA released,
// and move moulded parts out of WIP (to assembly, or to the FG store for dispatch).
const ACTIONS: { key: string; href: string; label: string; sub: string; view: ViewKey; perm?: Permission; icon: LucideIcon }[] = [
  { key: "approve", href: "/purchase/approvals", label: "Approve POs", sub: "Supplier orders the planner asked for", view: "orders", perm: "po.approve", icon: ClipboardCheck },
  { key: "store", href: "/stock?store=rm&view=staging", label: "Count & store", sub: "Count, label and bin what staging holds", view: "stock", perm: "stock.transfer", icon: PackageCheck },
  { key: "assembly", href: "/stock?store=wip&view=send#assembly", label: "Send for assembly", sub: "Moulded parts out of the WIP store", view: "stock", perm: "stock.transfer", icon: Wrench },
  { key: "fg", href: "/stock?store=wip&view=send", label: "Send to FG", sub: "WIP to the FG store, for pick lists and deliveries", view: "stock", perm: "stock.transfer", icon: ArrowRightLeft },
  { key: "consumables", href: "/stock?store=consumables&view=count", label: "Count consumables", sub: "At the end of each day, then restock", view: "stock", perm: "stock.count", icon: ListChecks },
];

export async function StoreActions({ user }: HomeProps): Promise<React.ReactNode> {
  const actions = ACTIONS.filter((a) => canView(user, a.view) && (!a.perm || can(user, a.perm)));
  if (actions.length === 0) return null;
  const { posToApprove, totals, kpis, toCount, toRestock } = await storeHomeData();
  // The number on each card: what waits for it now.
  const release = Number(kpis.find((k) => k.key === "wip-release")?.value.replace(/,/g, "") ?? 0);
  const count: Record<string, { n: number; urgent: boolean }> = {
    approve: { n: posToApprove, urgent: true }, store: { n: totals.toStore, urgent: totals.toStore > 0 }, fg: { n: release, urgent: release > 0 },
    consumables: { n: toCount, urgent: false },
  };
  return (
    <section className="space-y-2">
      <Eyebrow>Quick actions</Eyebrow>
      <nav aria-label="Quick actions">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {actions.map((a) => (
            <li key={a.key}>
              <Link href={a.href} className={cn(
                "flex h-full min-h-28 flex-col justify-between gap-2 rounded-xl border border-border bg-surface p-3 text-left",
                "transition-colors hover:border-border-strong hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2",
              )}>
                <span className="flex items-start justify-between gap-2">
                  <span className="grid size-9 place-items-center rounded-lg text-white" style={{ background: viewDef(a.view)?.bar }}>
                    <a.icon className="size-5" aria-hidden />
                  </span>
                  {(count[a.key]?.n ?? 0) > 0 && (
                    <span className={cn("rounded px-1.5 py-0.5 font-mono text-[11px] font-bold", count[a.key].urgent ? "bg-danger text-white" : "bg-surface-sunken text-ink-2")}>{count[a.key].n}</span>
                  )}
                </span>
                <span className="space-y-0.5">
                  <span className="block text-sm font-semibold leading-tight text-ink">{a.label}</span>
                  <span className="block text-xs text-ink-3">{a.key === "consumables" && toRestock > 0 ? `${toRestock} to restock` : a.sub}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </section>
  );
}

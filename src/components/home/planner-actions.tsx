import Link from "next/link";
import { Calculator, CalendarDays, CalendarRange, FileCheck2, FilePlus2, ShoppingCart, type LucideIcon } from "lucide-react";
import { can, canView, type Permission } from "@/server/auth/permissions";
import { viewDef, type ViewKey } from "@/lib/views";
import { Badge, Eyebrow } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { HomeProps } from "./types";

// The Planner's key actions, in the order the planner works. Same card as the Home screen buttons (screen-buttons.tsx);
// the icon tile takes the colour of the screen the action opens. `soon` marks a screen that is only a placeholder so far.
const ACTIONS: { href: string; label: string; sub: string; view: ViewKey; perm?: Permission; icon: LucideIcon; soon?: boolean }[] = [
  { href: "/demand/po/new", label: "New Customer PO", sub: "Paste or upload the schedule, review, confirm", view: "demand", icon: FilePlus2 },
  { href: "/mrp", label: "Materials to buy", sub: "Stock vs need: what to order, from whom, by when", view: "mrp", icon: Calculator },
  { href: "/orders/po/new", label: "New Supplier PO", sub: "Raise a PO to a supplier", view: "orders", perm: "po.manage", icon: ShoppingCart },
  { href: "/planning/month", label: "Month Planning", sub: "Suggested plan from open POs and deadlines", view: "planning", icon: CalendarRange, soon: true },
  { href: "/planning", label: "Plan", sub: "The factory plan: which mould runs where, by day", view: "planning", icon: CalendarDays },
  { href: "/orders/close", label: "Close order", sub: "Upload the customer's proof of delivery", view: "orders", icon: FileCheck2, soon: true },
];

export function PlannerActions({ user }: HomeProps) {
  const actions = ACTIONS.filter((a) => canView(user, a.view) && (!a.perm || can(user, a.perm)));
  if (actions.length === 0) return null;
  return (
    <section className="space-y-2">
      <Eyebrow>Quick actions</Eyebrow>
      <nav aria-label="Quick actions">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {actions.map((a) => (
            <li key={a.href}>
              <Link
                href={a.href}
                className={cn(
                  "flex h-full min-h-28 flex-col justify-between gap-2 rounded-xl border border-border bg-surface p-3 text-left",
                  "transition-colors hover:border-border-strong hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2",
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="grid size-9 place-items-center rounded-lg text-white" style={{ background: viewDef(a.view)?.bar }}>
                    <a.icon className="size-5" aria-hidden />
                  </span>
                  {a.soon && <Badge>Coming soon</Badge>}
                </span>
                <span className="space-y-0.5">
                  <span className="block text-sm font-semibold leading-tight text-ink">{a.label}</span>
                  <span className="block text-xs text-ink-3">{a.sub}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </section>
  );
}

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { can, canView, type Permission } from "@/server/auth/permissions";
import { viewDef, type ViewKey } from "@/lib/views";
import { Badge, Eyebrow } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { HomeUser } from "./types";

/** One key action. The icon takes the colour of the screen it opens; `soon` marks a screen that is only a placeholder so far. */
export interface HomeAction { href: string; label: string; sub: string; view: ViewKey; perm?: Permission; icon: LucideIcon; soon?: boolean }

/** A role's key actions as cards, in the order given, leaving out what the user may not open. */
export function ActionCards({ user, actions: all }: { user: HomeUser; actions: HomeAction[] }) {
  const actions = all.filter((a) => canView(user, a.view) && (!a.perm || can(user, a.perm)));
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

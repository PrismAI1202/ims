import Link from "next/link";
import { createElement } from "react";
import { cn } from "@/components/ui/cn";
import { iconFor } from "@/components/ui/nav-icons";
import type { NavGroup } from "./nav-data";

/** Home: one big button for every screen the signed-in user's role can open, in the menu's order. */
export function ScreenButtons({ groups }: { groups: NavGroup[] }) {
  // The account page lives in the top-bar menu, not here.
  // The account page lives in the top-bar menu, not here.
  const items = groups.filter((g) => g.name !== "DEVICE").flatMap((g) => g.items);
  if (items.length === 0) return null;
  return (
    <nav aria-label="Your screens">
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {items.map((n) => (
          <li key={n.href}>
            <Link
              href={n.href}
              className={cn(
                "flex min-h-24 flex-col justify-between gap-2 rounded-xl border border-border bg-surface p-3 text-left",
                "transition-colors hover:border-border-strong hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2",
              )}
            >
              <span className="grid size-9 place-items-center rounded-lg text-white" style={{ background: n.bar }}>
                {createElement(iconFor(n.view), { className: "size-5", "aria-hidden": true })}
              </span>
              <span className="text-sm font-semibold leading-tight text-ink">{n.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

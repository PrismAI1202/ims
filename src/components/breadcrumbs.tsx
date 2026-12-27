"use client";

import { HelpButton } from "@/components/help-panel";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, use, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, House } from "lucide-react";
import { parentOf, tabTitle, trailFor, type Crumb, type CrumbMenu } from "@/lib/breadcrumbs";
import { cn } from "@/components/ui/cn";

type Own = { path: string; tail: Crumb[] } | null;
const Tail = createContext<{ own: Own; set: React.Dispatch<React.SetStateAction<Own>> }>({ own: null, set: () => {} });

/** Holds what the open page says about itself, so the bar in the app frame can show it. */
export function CrumbProvider({ children }: { children: React.ReactNode }) {
  const [own, set] = useState<Own>(null);
  return <Tail value={useMemo(() => ({ own, set }), [own])}>{children}</Tail>;
}

/** Put on a page that knows better than its address: the steps after the screen, the open record's name last. Shows nothing itself. */
export function CrumbTail({ items }: { items: Crumb[] }) {
  const { set } = use(Tail), path = usePathname(), key = JSON.stringify(items);
  useEffect(() => {
    const mine = { path, tail: JSON.parse(key) as Crumb[] };
    set(mine);
    return () => set((now) => (now === mine ? null : now)); // the next page may have set its own already
  }, [set, path, key]);
  return null;
}

/** The breadcrumb bar, and the browser tab's title from the same trail: Back, then the way here. On a phone, only the last two steps, so it stays on one line. */
export function Breadcrumbs({ menu, home, className }: { menu: CrumbMenu[]; home: string; className?: string }) {
  const path = usePathname(), params = useSearchParams(), { own } = use(Tail);
  const trail = trailFor(path, new URLSearchParams(params), menu, home, own?.path === path ? own.tail : null);
  const parent = parentOf(trail);
  // The browser tab names the page the bar ends on. React puts <title> in the head; the root layout sets none, or there would be two.
  const title = <title>{tabTitle(trail, home)}</title>;
  if (!parent) return title;
  return (
    <>
    {title}
    <nav aria-label="Breadcrumb" className={cn("flex h-11 items-center gap-2 border-t border-line bg-surface-sunken px-3 text-[15px] print:hidden", className)}>
      <Link href={parent.href!} aria-label={`Back to ${parent.label}`} title={`Back to ${parent.label}`}
        className="inline-flex h-8 flex-none items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2.5 text-sm font-semibold text-ink hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-focus">
        <ArrowLeft size={16} aria-hidden />Back
      </Link>
      <ol className="flex min-w-0 items-center">
        {trail.map((c, i) => {
          const last = i === trail.length - 1;
          return (
            <li key={`${i}-${c.label}`} aria-current={last ? "page" : undefined} title={c.label}
              className={cn("items-center", last ? "flex min-w-0" : "flex-none", !last && (i < trail.length - 2 ? "hidden md:flex" : "flex"))}>
              {i > 0 && <ChevronRight size={16} aria-hidden className={cn("mx-1 flex-none text-ink-3", i === trail.length - 2 && "hidden md:block")} />}
              {c.href
                ? <Link href={c.href} className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 font-medium text-accent hover:bg-surface hover:underline focus-visible:outline-2 focus-visible:outline-focus">{i === 0 && <House size={16} aria-hidden />}{c.label}</Link>
                : <span className={cn("truncate px-1.5", last ? "font-semibold text-ink" : "whitespace-nowrap text-ink-2")}>{c.label}</span>}
            </li>
          );
        })}
      </ol>
      <HelpButton className="ml-auto" />
    </nav>
    </>
  );
}

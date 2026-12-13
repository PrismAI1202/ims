"use client";

import { createElement } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { DropdownMenu } from "radix-ui";
import { Bell, ChevronDown, Factory, Search } from "lucide-react";
import { ScanButton } from "@/components/scan-button";
import { litPath, type NavGroup, type Tab } from "@/components/nav-data";
import { cn } from "./cn";
import { iconFor } from "./nav-icons";
import { ThemeSwitch } from "./theme";
import { isThemedRoute } from "./themed-routes";

export type ShellLabels = {
  plant: string; home: string; search: string; scanTitle: string; scanHint: string; scanLabel: string;
  notifications: string; account: string; theme: string; menu: string;
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

export function AppShell({ plantName, groups, tabs, user, signOut, labels, children }: {
  plantName: string; groups: NavGroup[]; tabs: Tab[]; user: { name: string; roleName: string }; signOut: React.ReactNode;
  labels: ShellLabels; children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const toTrace = (code: string) => { router.push(`/trace?q=${encodeURIComponent(code)}`); };
  const railHrefs = ["/dashboard", ...groups.flatMap((g) => g.items.map((i) => i.href))];
  const lit = litPath(pathname, railHrefs);
  const tabHrefs = tabs.filter((t) => t.href !== "/more").map((t) => t.href);
  const tabLit = litPath(pathname, tabHrefs);

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface px-3 print:hidden">
        <div className="flex min-w-0 items-center gap-2 rounded-[10px] px-2">
          <Factory size={20} aria-hidden className="hidden flex-none text-ink-2 md:block" />
          <div className="min-w-0 leading-tight">
            <div className="text-xs font-medium text-ink-3">{labels.plant}</div>
            <div className="truncate font-semibold">{plantName}</div>
          </div>
        </div>
        <form role="search" className="ml-3 hidden max-w-sm flex-1 items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-3 md:flex"
          onSubmit={(e) => { e.preventDefault(); const q = new FormData(e.currentTarget).get("q"); if (typeof q === "string" && q.trim()) toTrace(q.trim()); }}>
          <Search size={18} aria-hidden className="text-ink-3" />
          <input name="q" aria-label={labels.search} placeholder={labels.search} className="h-10 w-full min-w-0 bg-transparent text-[15px] placeholder:text-ink-3 focus:outline-none" />
          <ScanButton onScan={toTrace} title={labels.scanTitle} hint={labels.scanHint} label={labels.scanLabel} size="sm" />
        </form>
        <div className="ml-auto flex items-center gap-1">
          <Link href="/dashboard" aria-label={labels.notifications} className="flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-surface-sunken">
            <Bell size={20} aria-hidden />
          </Link>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger aria-label={labels.account} className="flex items-center gap-1 rounded-full p-1 hover:bg-surface-sunken">
              <span className="flex size-9 items-center justify-center rounded-full bg-info-bg text-sm font-semibold text-info-ink">{initials(user.name)}</span>
              <ChevronDown size={16} aria-hidden className="hidden text-ink-3 md:block" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={8} className="z-50 w-72 rounded-[10px] border border-line bg-surface p-2 text-ink shadow-md">
                <div className="px-2 pb-2"><b className="block truncate">{user.name}</b><span className="text-sm text-ink-3">{user.roleName}</span></div>
                <DropdownMenu.Item asChild><Link href="/account" className="flex min-h-11 items-center rounded-md px-2 outline-none data-[highlighted]:bg-surface-sunken">{labels.account}</Link></DropdownMenu.Item>
                <div className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{labels.theme}</div>
                <ThemeSwitch className="mx-1" />
                <DropdownMenu.Separator className="my-2 h-px bg-line" />
                <div className="px-1">{signOut}</div>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Side rail (laptop) */}
        <nav aria-label={labels.menu} className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-60 flex-none flex-col gap-4 overflow-y-auto border-r border-line bg-surface p-3 md:flex print:hidden">
          <RailLink href="/dashboard" label={labels.home} icon="home" on={lit === "/dashboard"} />
          {groups.map((g) => (
            <div key={g.name} className="flex flex-col gap-0.5">
              <div className="px-3 pb-1 text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{g.name}</div>
              {g.items.map((n) => <RailLink key={n.href} href={n.href} label={n.name} icon={n.view} on={n.href === lit} />)}
            </div>
          ))}
        </nav>

        {/* Page. Old screens are kept light until rebuilt (themed-routes.ts). */}
        <main data-theme={isThemedRoute(pathname) ? undefined : "light"}
          className="relative min-w-0 flex-1 bg-canvas p-4 pb-28 text-ink md:p-8 md:pb-8 print:p-0">
          {children}
        </main>
      </div>

      {/* Bottom tab bar (phone) with a raised Scan button in the middle */}
      <nav aria-label={labels.menu} className="fixed inset-x-0 bottom-0 z-30 grid h-[68px] items-center border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
        style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
        {tabs.flatMap((t, i) => {
          const key = t.href === "/dashboard" ? "home" : t.href === "/more" ? "more" : t.view;
          const on = t.href === "/more" ? !tabLit : t.href === tabLit;
          const link = (
            <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined}
              className={cn("flex min-h-12 flex-col items-center justify-center gap-0.5 text-xs font-medium text-ink-3", on && "font-semibold text-primary-ink")}>
              {createElement(iconFor(key), { size: 22, "aria-hidden": true })}<span className="max-w-full truncate px-1">{t.label}</span>
            </Link>
          );
          if (i !== Math.floor(tabs.length / 2)) return [link];
          return [
            <div key="scan" className="flex justify-center">
              <ScanButton onScan={toTrace} title={labels.scanTitle} hint={labels.scanHint} label={labels.scanLabel}
                variant="fab" className="-mt-6 flex size-14 items-center justify-center rounded-full bg-primary text-on-primary shadow-md" />
            </div>,
            link,
          ];
        })}
      </nav>
    </div>
  );
}

function RailLink({ href, label, icon, on }: { href: string; label: string; icon?: string; on: boolean }) {
  return (
    <Link href={href} aria-current={on ? "page" : undefined}
      className={cn("flex min-h-10 items-center gap-2.5 rounded-md px-3 text-[15px] font-medium text-ink-2 hover:bg-surface-sunken", on && "bg-primary-soft font-semibold text-ink")}>
      {createElement(iconFor(icon), { size: 18, "aria-hidden": true, className: "flex-none" })}<span className="truncate">{label}</span>
    </Link>
  );
}

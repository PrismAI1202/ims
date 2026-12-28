"use client";

import { PermissionsProvider } from "@/components/permissions";
import { ShortMessage } from "@/components/short-message";
import { createElement, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { DropdownMenu } from "radix-ui";
import { useTheme } from "next-themes";
import { Check, ChevronDown, Factory, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { Breadcrumbs, CrumbProvider } from "@/components/breadcrumbs";
import { NotificationBell } from "@/components/notification-bell";
import { ScanButton } from "@/components/scan-button";
import { rememberSearch, TraceSearch } from "@/components/trace-search";
import { litPath, type NavGroup, type Tab } from "@/components/nav-data";
import { codeOf } from "@/lib/scan-parse";
import { traceHref } from "@/lib/trace";
import { cn } from "./cn";
import { CountPill } from "./count-pill";
import { iconFor } from "./nav-icons";
import { isThemedRoute } from "./themed-routes";
import { Toaster } from "./toaster";
import { useWorkCounts } from "./use-work-counts";

export type ShellLabels = {
  plant: string; home: string; search: string; scanTitle: string; scanHint: string; scanLabel: string;
  notifications: string; account: string; theme: string; menu: string; signOut: string;
  themes: { system: string; light: string; dark: string };
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

export function AppShell({ plantName, groups: menu, tabs, user, permissions, signOutAction, labels, children }: {
  plantName: string; groups: NavGroup[]; tabs: Tab[]; user: { name: string; roleName: string }; /** For hints on the screen (Help), never for safety. */ permissions: readonly string[]; signOutAction: () => Promise<void>;
  labels: ShellLabels; children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { groups, counts } = useWorkCounts(menu, pathname);
  const [signingOut, startSignOut] = useTransition();
  const toTrace = (scan: string) => { const code = codeOf(scan); if (code) rememberSearch(code); router.push(traceHref(code)); };
  const railHrefs = ["/dashboard", ...groups.flatMap((g) => g.items.map((i) => i.href))];
  const lit = litPath(pathname, railHrefs);
  const tabHrefs = tabs.filter((t) => t.href !== "/more").map((t) => t.href);
  const tabLit = litPath(pathname, tabHrefs);

  return (
    <PermissionsProvider permissions={permissions}>
    <CrumbProvider>
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <ShortMessage />
      {/* Top bar */}
      <header className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center gap-x-2 border-b border-line bg-surface px-3 print:hidden">
        <div className="flex min-w-0 items-center gap-2 rounded-[10px] px-2">
          <Factory size={20} aria-hidden className="hidden flex-none text-ink-2 md:block" />
          <div className="min-w-0 leading-tight">
            <div className="text-xs font-medium text-ink-3">{labels.plant}</div>
            <div className="truncate font-semibold">{plantName}</div>
          </div>
        </div>
        {/* The menu: one button per group opens its screens. Beside the search on a wide screen, on its own row below it on a narrower one. */}
        <nav aria-label={labels.menu} className="order-last -mx-3 hidden h-11 w-[calc(100%+1.5rem)] items-center gap-1 overflow-x-auto border-t border-line px-3 md:flex xl:order-none xl:mx-0 xl:ml-2 xl:h-14 xl:w-auto xl:overflow-visible xl:border-t-0 xl:px-0 print:hidden">
          <BarLink href="/dashboard" label={labels.home} icon="home" on={lit === "/dashboard"} />
          {/* Account is in the profile menu on the right, so it is left out here. */}
          {groups.map((g) => ({ ...g, items: g.items.filter((i) => i.href !== "/account") })).map((g) => {
            const only = g.items.length === 1 ? g.items[0] : null; // one screen in the group: its own button, no menu to open
            return only ? <BarLink key={g.name} href={only.href} label={only.name} icon={only.view} on={only.href === lit} badge={only.badge} /> : <NavBucket key={g.name} group={g} lit={lit} />;
          })}
        </nav>
        {/* Search, bell and profile stay together: when the menu is long the search gets narrower, and nothing drops to a row of its own. */}
        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1 xl:min-w-56">
        <div className="flex min-w-0 flex-1 justify-end xl:max-w-72">
          {/* Traceability has the search on the page itself. */}
          {pathname !== "/trace" && <TraceSearch variant="bar" label={labels.search} scanTitle={labels.scanTitle} scanHint={labels.scanHint} scanLabel={labels.scanLabel}
          suggest={groups.some((g) => g.items.some((i) => i.view === "trace"))} />}
        </div>
        <div className="flex flex-none items-center gap-1">
          <NotificationBell label={labels.notifications} />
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
                <ThemeItems labels={labels.themes} />
                <DropdownMenu.Separator className="my-2 h-px bg-line" />
                {/* Call the action on select: a <form> here is unmounted when the menu closes, before it can submit. */}
                <DropdownMenu.Item disabled={signingOut} onSelect={() => startSignOut(() => signOutAction())}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left font-medium text-danger-ink outline-none data-[highlighted]:bg-danger-bg data-[disabled]:opacity-60">
                  <LogOut size={18} aria-hidden />{labels.signOut}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
        </div>
        {/* Where you are, on every screen, always in view. Its last row: the menu is order-last too, and comes before it in the page. */}
        <Breadcrumbs menu={groups.flatMap((g) => g.items)} home={labels.home} className="order-last -mx-3 w-[calc(100%+1.5rem)] md:px-6" />
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Page. Old screens are kept light until rebuilt (themed-routes.ts). */}
        <main data-theme={isThemedRoute(pathname) ? undefined : "light"}
          className="relative min-w-0 flex-1 bg-canvas p-4 pb-28 text-ink md:px-6 md:py-6 md:pb-6 print:p-0">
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
              <span className="relative">{createElement(iconFor(key), { size: 22, "aria-hidden": true })}<CountPill n={t.view && counts[t.view]} className="absolute -top-2 left-3.5" /></span><span className="max-w-full truncate px-1">{t.label}</span>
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
      <Toaster />
    </div>
    </CrumbProvider>
    </PermissionsProvider>
  );
}

const useMounted = () => useSyncExternalStore(() => () => {}, () => true, () => false);

/** System / Light / Dark as menu radio items, so arrow keys reach them inside the account menu. */
function ThemeItems({ labels }: { labels: ShellLabels["themes"] }) {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  const opts = [{ key: "system", label: labels.system, Icon: Monitor }, { key: "light", label: labels.light, Icon: Sun }, { key: "dark", label: labels.dark, Icon: Moon }] as const;
  return (
    <DropdownMenu.RadioGroup value={mounted ? theme : undefined} onValueChange={setTheme}>
      {opts.map(({ key, label, Icon }) => (
        <DropdownMenu.RadioItem key={key} value={key} onSelect={(e) => e.preventDefault()}
          className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-surface-sunken data-[state=checked]:font-semibold">
          <Icon size={18} aria-hidden className="text-ink-2" /><span className="flex-1">{label}</span>
          <DropdownMenu.ItemIndicator><Check size={16} aria-hidden className="text-primary-ink" /></DropdownMenu.ItemIndicator>
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  );
}

const barLink = "flex min-h-10 flex-none items-center gap-2 whitespace-nowrap rounded-md px-3 text-[15px] font-medium text-ink-2 outline-none hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-focus xl:px-2 2xl:px-3";

function BarLink({ href, label, icon, on, badge }: { href: string; label: string; icon?: string; on: boolean; badge?: number }) {
  return (
    <Link href={href} aria-current={on ? "page" : undefined} className={cn(barLink, on && "bg-primary-soft font-semibold text-ink")}>
      {/* No icon on a middle-sized laptop: with the numbers in, the bar would need a second row. */}
      {createElement(iconFor(icon), { size: 18, "aria-hidden": true, className: "flex-none xl:hidden min-[1700px]:block" })}{label}
      <CountPill n={badge} />
    </Link>
  );
}

const sentence = (name: string) => name.charAt(0) + name.slice(1).toLowerCase(); // "STORE & SHOP FLOOR" -> "Store & shop floor"

/** One group of screens as a menu button. It opens when the pointer rests on it, or on a click, tap or key press. */
function NavBucket({ group, lit }: { group: NavGroup; lit: string | undefined }) {
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  const enter = () => { window.clearTimeout(timer.current); setOpen(true); };
  const leave = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(false), 150); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const here = group.items.some((i) => i.href === lit), waiting = group.items.reduce((a, i) => a + (i.badge ?? 0), 0);
  if (group.items.length === 0) return null;
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenu.Trigger onPointerEnter={enter} onPointerLeave={leave} onPointerDown={(e) => { if (open && e.pointerType === "mouse") e.preventDefault(); }}
        className={cn(barLink, "cursor-pointer data-[state=open]:bg-surface-sunken", here && "bg-primary-soft font-semibold text-ink")}>
        {sentence(group.name)}
        <CountPill n={waiting} />
        <ChevronDown size={14} aria-hidden className="text-ink-3" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={2} onPointerEnter={enter} onPointerLeave={leave} onCloseAutoFocus={(e) => e.preventDefault()}
          className="z-50 w-72 rounded-[10px] border border-line bg-surface p-1.5 text-ink shadow-md">
          {group.items.map((n) => (
            <DropdownMenu.Item key={n.href} asChild>
              <Link href={n.href} aria-current={n.href === lit ? "page" : undefined}
                className={cn("flex min-h-10 items-center gap-2.5 rounded-md px-2.5 text-[15px] font-medium text-ink-2 outline-none data-[highlighted]:bg-surface-sunken", n.href === lit && "bg-primary-soft font-semibold text-ink")}>
                {createElement(iconFor(n.view), { size: 18, "aria-hidden": true, className: "flex-none" })}<span className="truncate">{n.name}</span>
                <CountPill n={n.badge} className="ml-auto" />
              </Link>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { CountPill } from "@/components/ui/count-pill";

const COOKIE = "side-panel"; // read in rail-frame.tsx

/** One part of a screen in its left panel. `label` is the short name the folded strip shows. */
export interface RailItem {
  key: string; label: string; title: string; href?: string; count?: number; note?: string; /** How much waits for this user: a red number, in place of `count`. */ badge?: number;
  /** The note is work waiting for this user: red, and a dot when folded. */ urgent?: boolean;
  /** A small heading above the first item of each group. */ group?: string;
}
interface RailProps { name: string; items: RailItem[]; open: string | null; /** For a screen that switches in the browser, instead of a link. */ onPick?: (key: string) => void }

function Go({ item, onPick, ...rest }: { item: RailItem; onPick?: (key: string) => void; className: string; title?: string; "aria-current"?: "page"; children: React.ReactNode }) {
  return onPick || !item.href
    ? <button type="button" onClick={() => onPick?.(item.key)} {...rest} className={cn("w-full cursor-pointer", rest.className)} />
    : <Link href={item.href} {...rest} />;
}

/** The parts of a screen, on its left. It folds to a narrow strip; one choice for the whole app, in a cookie so the page draws right the first time. */
export function SideRail({ name, items, open, onPick, folded: start }: RailProps & { folded: boolean }) {
  const [folded, setFolded] = useState(start);
  const toggle = () => {
    setFolded(!folded);
    document.cookie = `${COOKIE}=${folded ? "open" : "folded"}; path=/; max-age=31536000; samesite=lax`;
  };
  const Icon = folded ? PanelLeftOpen : PanelLeftClose;
  return (
    <aside className={cn("hidden flex-none border-r border-panel-line bg-panel lg:block print:hidden", folded ? "w-[84px]" : "w-[240px] xl:w-[260px]")}>
      <div className="sticky top-[8.25rem] max-h-[calc(100dvh-8.25rem)] overflow-y-auto px-2 py-3 xl:top-[6.25rem] xl:max-h-[calc(100dvh-6.25rem)]">
        <button type="button" onClick={toggle} aria-expanded={!folded} title={folded ? "Show names" : "Fold this panel"}
          className={cn("mb-2 flex min-h-10 w-full cursor-pointer items-center rounded-lg px-3 text-left text-[13px] font-semibold text-panel-ink hover:bg-panel-hover", folded ? "justify-center" : "justify-between")}>
          {folded ? <span className="sr-only">Show names</span> : <span>{name}<span className="sr-only">, fold this panel</span></span>}
          <Icon size={18} aria-hidden className="flex-none" />
        </button>
        <nav aria-label={name} className="space-y-0.5">
          {items.map((s, i) => {
            const on = s.key === open, heading = s.group && s.group !== items[i - 1]?.group;
            return (
              <Fragment key={s.key}>
                {heading && (folded ? i > 0 && <hr className="mx-2 my-2 border-panel-line" /> : <p className={cn("px-3 pb-1 text-xs text-panel-ink", i > 0 && "pt-4")}>{s.group}</p>)}
                <Go item={s} onPick={onPick} aria-current={on ? "page" : undefined} title={folded ? [s.title, s.note].filter(Boolean).join(": ") : undefined}
                  className={cn("relative block rounded-lg", on ? "bg-surface shadow-sm" : "hover:bg-panel-hover", folded ? "px-1 py-3 text-center" : "px-3 py-2 text-left")}>
                  {on && <span aria-hidden className="absolute inset-y-0 left-0 w-1 rounded-l-lg bg-primary" />}
                  {folded ? (
                    <>
                      <span aria-hidden className={cn("block text-[13px] leading-tight", on ? "font-semibold text-ink" : "font-medium text-ink-2")}>{s.label}</span>
                      <span className="sr-only">{s.title}{s.note && `, ${s.note}`}</span>
                      {s.badge ? <CountPill n={s.badge} quiet className="mt-1 inline-block" /> : s.urgent && <span aria-hidden className="absolute right-1.5 top-1.5 size-2 rounded-full bg-danger" />}
                    </>
                  ) : (
                    <>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={on ? "font-semibold text-ink" : "font-medium text-ink-2"}>{s.title}</span>
                        {s.badge ? <CountPill n={s.badge} /> : s.count !== undefined && <span className="text-[13px] tabular-nums text-panel-ink">{s.count.toLocaleString("en-IN")}</span>}
                      </span>
                      {s.note && <span className={cn("block text-xs", s.urgent ? "font-semibold text-danger-ink" : "text-panel-ink")}>{s.note}</span>}
                    </>
                  )}
                </Go>
              </Fragment>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}

/** The same choice on a phone or a narrow window: side by side when there are two or three, else a drop-down. */
export function RailPicker({ name, items, open, onPick }: RailProps) {
  const router = useRouter();
  if (items.length <= 3) {
    return (
      <nav aria-label={name} className="flex gap-1 rounded-[10px] bg-panel p-1 lg:hidden print:hidden">
        {items.map((s) => (
          <Go key={s.key} item={s} onPick={onPick} aria-current={s.key === open ? "page" : undefined}
            className={cn("flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1.5 text-center text-[14px] leading-tight", s.key === open ? "bg-surface font-semibold text-ink shadow-sm" : "font-medium text-ink-2")}>
            <span>{s.title}</span>{s.badge ? <CountPill n={s.badge} quiet /> : s.urgent && <span aria-hidden className="size-2 flex-none rounded-full bg-danger" />}{s.urgent && <span className="sr-only">, {s.note}</span>}
          </Go>
        ))}
      </nav>
    );
  }
  const go = (key: string) => { const s = items.find((x) => x.key === key); if (!s) return; if (onPick) onPick(key); else if (s.href) router.push(s.href); };
  const option = (s: RailItem) => <option key={s.key} value={s.key}>{s.title}{s.urgent ? ` (${s.note})` : ""}</option>;
  const groups = [...new Set(items.map((s) => s.group ?? ""))];
  return (
    <select aria-label={name} value={open ?? ""} onChange={(e) => go(e.target.value)}
      className="min-h-12 w-full rounded-[10px] border border-border-strong bg-surface px-3 text-[17px] font-semibold text-ink lg:hidden print:hidden">
      {!open && <option value="">Choose one</option>}
      {groups.map((g) => (g ? <optgroup key={g} label={g}>{items.filter((s) => s.group === g).map(option)}</optgroup> : items.filter((s) => !s.group).map(option)))}
    </select>
  );
}

/** A screen with its parts on the left, filling the height under the header. With fewer than two parts there is no panel. */
export function RailLayout({ folded, children, ...rail }: RailProps & { folded: boolean; children: React.ReactNode }) {
  if (rail.items.length < 2) return <div className="space-y-4">{children}</div>;
  return (
    <div className="lg:-m-6 lg:flex lg:min-h-[calc(100dvh-8.25rem)] xl:min-h-[calc(100dvh-6.25rem)] print:m-0">
      <SideRail {...rail} folded={folded} />
      <div className="min-w-0 flex-1 space-y-4 lg:p-6 print:p-0">
        <RailPicker {...rail} />
        {children}
      </div>
    </div>
  );
}

/** A second strip beside the left panel, for a part made of a few lists of its own. Under the wide layout it is a row above the list. */
export function SubRail({ name, items, open, children }: { name: string; items: (RailItem & { href: string })[]; open: string; children: React.ReactNode }) {
  return (
    <div className="xl:-m-6 xl:flex xl:min-h-[calc(100dvh-6.25rem)] print:m-0">
      <nav aria-label={name} className="hidden w-52 flex-none border-r border-line bg-surface xl:block print:hidden">
        <ul className="sticky top-[6.25rem] space-y-0.5 px-2 py-3">
          {items.map((s) => (
            <li key={s.key}>
              <Link href={s.href} aria-current={s.key === open ? "page" : undefined} className={cn("relative block rounded-lg px-3 py-2 transition-colors duration-150 motion-reduce:transition-none", s.key === open ? "bg-primary-soft" : "hover:bg-surface-sunken")}>
                {s.key === open && <span aria-hidden className="absolute inset-y-0 left-0 w-1 rounded-l-lg bg-primary" />}
                <span className="flex items-baseline justify-between gap-2"><span className={s.key === open ? "font-semibold text-ink" : "font-medium text-ink-2"}>{s.title}</span>{s.count !== undefined && <span className="text-[13px] tabular-nums text-ink-3">{s.count}</span>}</span>
                {s.note && <span className="block text-xs text-ink-3">{s.note}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1 space-y-4 xl:p-6 print:p-0">
        <nav aria-label={name} className="flex gap-x-6 border-b border-line xl:hidden print:hidden">
          {items.map((s) => <Link key={s.key} href={s.href} aria-current={s.key === open ? "page" : undefined} className={cn("flex min-h-11 items-center gap-1.5 border-b-[3px] text-[15px]", s.key === open ? "border-primary font-semibold text-ink" : "border-transparent font-medium text-ink-2")}>{s.title}{s.count !== undefined && ` (${s.count})`}</Link>)}
        </nav>
        {children}
      </div>
    </div>
  );
}

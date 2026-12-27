import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Explain, ExplainBeside } from "@/components/info-tip";
import { StackTable } from "./data-table";
import { buttonClass } from "./ui/button";
import { TONE_CLASS } from "./ui/tones";

export type Tone = "danger" | "warn" | "ok" | "info" | "neutral";

const TONE: Record<Tone, string> = TONE_CLASS;

/** Page title block: eyebrow, title, subtitle, actions on the right. Light, on the page (the dark band is retired). */
export function PageHeader({ eyebrow, title, subtitle, right, children }: {
  eyebrow?: string; title: string; subtitle?: string; right?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <header className="mb-4 border-b border-line pb-3 md:mb-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {eyebrow && <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{eyebrow}</div>}
          <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">{title}</h1>
          {subtitle && <p className="text-sm text-ink-3">{subtitle}</p>}
        </div>
        {right && <div className="flex flex-wrap gap-2">{right}</div>}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </header>
  );
}

/** "STORE_INCHARGE" -> "Store Incharge". */
export function roleLabel(role: string) {
  return role.toLowerCase().split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

/** Small secondary button for the page header's right side. */
export const headerBtnCls = buttonClass({ variant: "secondary", size: "sm" });

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-[10px] border border-line bg-surface p-4 shadow-sm ${className}`}>{children}</section>;
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  const title = <h2 className="text-[17px] font-semibold">{children}</h2>;
  return typeof children === "string" ? <ExplainBeside word={children}>{title}</ExplainBeside> : title;
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  const title = <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{children}</h2>;
  return typeof children === "string" ? <ExplainBeside word={children}>{title}</ExplainBeside> : title;
}

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${TONE[tone]}`}>{children}</span>
  );
}

export function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-[11px] text-ink-2">{children}</span>
  );
}

export function Mono({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <span className={`font-mono ${className}`}>{children}</span>;
}

/** Big coloured count tile (Below min / Near ROP / Optimal). */
export function StatTile({
  n,
  label,
  className,
  href,
  active,
}: {
  n: number;
  label: string;
  className: string;
  href?: string;
  active?: boolean;
}) {
  const cls = `flex flex-col rounded-[10px] px-3 py-2.5 text-left ${className} ${active ? "outline-[3px] outline-offset-2 outline-ink" : ""}`;
  const body = (
    <>
      <span className="font-display text-[28px] font-extrabold leading-none">{n}</span>
      <span className="mt-1 text-xs font-semibold">{label}</span>
    </>
  );
  return href ? (
    <Link href={href} scroll={false} className={cls} aria-current={active ? "true" : undefined}>
      {body}
    </Link>
  ) : (
    <div className={`relative ${cls}`}>{body}<span className="absolute right-2 top-2 leading-none"><Explain word={label} /></span></div>
  );
}

/** Tall tappable row ending in a chevron. */
export function ListRow({
  href,
  title,
  sub,
  right,
}: {
  href: string;
  /** Retired: left colour bars are no longer drawn. Kept so callers compile. */
  bar?: string;
  title: string;
  sub?: string;
  right?: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex min-h-16 items-center gap-3 border-b border-line px-3.5 py-2.5 last:border-b-0"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-semibold">{title}</span>
        {sub && <span className="text-xs leading-snug text-ink-2">{sub}</span>}
      </span>
      {right}
      <ChevronRight size={18} className="flex-none text-ink-3" aria-hidden />
    </Link>
  );
}

/**
 * A page's views as underlined tabs (the design's store views: "Staging · 3", Stock, Bins): a hairline under the row, the open one
 * underlined in ink. Links, so a view survives a reload.
 */
export function ViewTabs({ label, tabs }: { label: string; tabs: { href: string; label: string; active: boolean; n?: number }[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-x-5 border-b border-line">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} scroll={false} aria-current={t.active ? "page" : undefined}
          className={`-mb-px flex min-h-11 items-center border-b-2 px-0.5 text-[14px] ${t.active ? "border-ink font-semibold text-ink" : "border-transparent font-medium text-ink-2 hover:text-ink"}`}>
          {t.label}{t.n ? ` · ${t.n}` : ""}
        </Link>
      ))}
    </nav>
  );
}

/** Segmented control made of links (server-friendly). */
export function SegmentedTabs({
  tabs,
}: {
  tabs: { href: string; label: string; active: boolean }[];
}) {
  return (
    <nav
      aria-label="Sections"
      // More than 4 tabs don't fit a phone row: wrap to rows of 3 there, one row from md up.
      className={`grid gap-1 rounded-[10px] bg-surface-sunken p-1 ${tabs.length > 4 ? "grid-cols-3 md:grid-cols-[repeat(var(--tabs),minmax(0,1fr))]" : "grid-cols-[repeat(var(--tabs),minmax(0,1fr))]"}`}
      style={{ "--tabs": tabs.length } as React.CSSProperties}
    >
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={`flex min-h-10 items-center justify-center rounded-md px-1 text-center text-[13px] ${
            t.active ? "bg-surface font-semibold text-ink shadow-sm" : "font-medium text-ink-2"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Table with the design's dividers; on phones each row becomes a labelled card.
 * `scroll`: long lists scroll inside their own box (header stays put) instead of stretching the page.
 */
export function DataTable({ children, scroll = false }: { children: React.ReactNode; scroll?: boolean }) {
  return (
    <div className={`rounded-[10px] border border-line bg-surface md:overflow-x-auto ${scroll ? "max-h-[min(46dvh,28rem)] overflow-y-auto overscroll-contain" : ""}`}>
      <StackTable className={scroll ? "[&_th]:sticky [&_th]:top-0 [&_th]:z-10" : ""}>{children}</StackTable>
    </div>
  );
}

/**
 * A list that scrolls inside its own box, so a page with hundreds of records stays one screen tall and the header and tabs stay in
 * view. `size="lg"` is for the main work list, `"md"` for a history list under it.
 */
export function ScrollArea({ children, size = "lg", label }: { children: React.ReactNode; size?: "lg" | "md"; label?: string }) {
  return (
    <div
      role="region" aria-label={label} tabIndex={0}
      className={`overflow-y-auto overscroll-contain rounded-[10px] pr-1 [scrollbar-gutter:stable] focus-visible:outline-2 focus-visible:outline-focus ${size === "lg" ? "max-h-[min(54dvh,40rem)]" : "max-h-[min(34dvh,22rem)]"}`}
    >
      {children}
    </div>
  );
}

/** Stock level against its Min marker; fill is relative to Max (as in the design's Stores cards). */
export function MinMaxBar({
  value, min, max, color,
}: { value: number; min: number; max: number; color: string }) {
  const top = Math.max(max, value, 1);
  const w = Math.min(100, (value / top) * 100);
  const m = Math.min(100, (min / top) * 100);
  return (
    <div aria-hidden className="relative h-2.5 rounded-[5px] bg-surface-sunken">
      <span className="absolute inset-y-0 left-0 rounded-[5px]" style={{ width: `${w}%`, background: color }} />
      <span className="absolute -inset-y-[3px] w-0.5 bg-ink" style={{ left: `${m}%` }} />
    </div>
  );
}

/** Plain progress bar (e.g. bins scanned onto a truck). */
export function ProgressBar({ value, max, color = "var(--primary)" }: { value: number; max: number; color?: string }) {
  const w = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-2.5 rounded-[5px] bg-surface-sunken">
      <span className="block h-2.5 rounded-[5px]" style={{ width: `${w}%`, background: color }} />
    </div>
  );
}

export const BLEND_COLORS = { virgin: "#1D4ED8", regrind: "#E98A3E", masterbatch: "#15171A" } as const;

/** Virgin / regrind / masterbatch split, as on the design's BOM cards. */
/** A bar of parts adding up to 100%. A part's `title` shows on hover and, together, names the bar for screen readers. */
/** A bar split into coloured parts. `head` puts a small caption above each part, as wide as it is (narrow parts drop their figure). */
export function StackedBar({ parts }: { parts: { pct: number; color: string; label?: string; title?: string; head?: string; headNote?: string }[] }) {
  const shown = parts.filter((p) => p.pct > 0), named = shown.some((p) => p.title), heads = shown.some((p) => p.head);
  const total = shown.reduce((a, p) => a + p.pct, 0) || 100;
  const bar = (
    <div {...(named ? { role: "img", "aria-label": shown.map((p) => p.title).filter(Boolean).join("; ") } : { "aria-hidden": true })} className="flex h-3.5 gap-0.5 overflow-hidden rounded-[7px] bg-surface-sunken">
      {shown.map((p, i) => (
        <span key={i} title={p.title} className={`flex min-w-1.5 items-center justify-center text-[9px] font-bold text-white${p.title ? " cursor-help" : ""}`} style={{ width: `${p.pct}%`, background: p.color }}>
          {p.pct >= 14 ? p.label : ""}
        </span>
      ))}
    </div>
  );
  if (!heads) return bar;
  return (
    <div>
      <div aria-hidden className="mb-1 flex gap-0.5 text-xs font-semibold text-ink-2">
        {shown.map((p, i) => (
          <span key={i} title={p.title} className={`min-w-1.5 whitespace-nowrap ${i === shown.length - 1 ? "overflow-visible" : "truncate"}`} style={{ width: `${(p.pct / total) * 100}%` }}>
            {p.head}{p.headNote && p.pct / total >= 0.1 ? <span className="font-normal text-ink-3"> {p.headNote}</span> : null}
          </span>
        ))}
      </div>
      {bar}
    </div>
  );
}

export function LegendDot({ color, label, border }: { color: string; label: string; border?: boolean }) {
  return (
    <span className="flex items-center gap-1">
      <span className="size-3 rounded-[3px]" style={{ background: color, border: border ? "1px solid #C9C5BC" : undefined }} />
      {label}
    </span>
  );
}

/** Light pill filters rendered as links, for use on the canvas background. */
export function Chips({
  chips,
}: { chips: { href: string; label: string; active: boolean; n?: number }[] }) {
  return (
    <div role="group" className="flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <Link
          key={c.label}
          href={c.href}
          scroll={false}
          aria-current={c.active ? "true" : undefined}
          className={`flex min-h-9 items-center gap-1.5 rounded-full border-[1.5px] px-3.5 text-[13px] font-semibold ${
            c.active ? "border-primary bg-primary-soft text-ink" : "border-border-strong bg-surface text-ink"
          }`}
        >
          {c.label}
          {c.n !== undefined && <span className="font-mono text-[11px] opacity-70">{c.n}</span>}
        </Link>
      ))}
    </div>
  );
}

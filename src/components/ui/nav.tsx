import Link from "next/link";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "./cn";

export function PageHeader({ crumbs = [], title, subtitle, actions, backLabel = "Back to" }: {
  crumbs?: { href: string; label: string }[]; title: string; subtitle?: React.ReactNode; actions?: React.ReactNode; backLabel?: string;
}) {
  const parent = crumbs.at(-1);
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3 md:mb-6">
      <div className="min-w-0">
        {parent && (
          <Link href={parent.href} className="mb-1 flex min-h-10 items-center gap-1 text-sm font-medium text-primary-ink md:hidden">
            <ChevronLeft size={18} aria-hidden /><span>{backLabel} {parent.label}</span>
          </Link>
        )}
        {crumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="hidden md:block">
            <ol className="flex flex-wrap items-center gap-1.5 text-sm text-ink-3">
              {crumbs.map((c) => (
                <li key={c.href} className="flex items-center gap-1.5">
                  <Link href={c.href} className="text-primary-ink">{c.label}</Link><ChevronRight size={14} aria-hidden />
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="text-2xl font-semibold [overflow-wrap:anywhere]">{title}</h1>
        {subtitle && <p className="text-sm text-ink-3">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

const Count = ({ n }: { n?: number }) => n === undefined ? null : (
  <span className="min-w-5 rounded-full bg-ink-2 px-1.5 text-center text-xs font-semibold leading-[18px] text-surface">{n}</span>
);

export function Tabs({ variant, label, items }: { variant: "segmented" | "underline"; label: string; items: { href: string; label: string; active: boolean; count?: number }[] }) {
  if (variant === "segmented") return (
    <nav aria-label={label} className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
      {items.map((t) => (
        <Link key={t.href} href={t.href} scroll={false} aria-current={t.active ? "page" : undefined}
          className={cn("flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-[15px] font-medium text-ink-2",
            t.active && "bg-surface font-semibold text-ink shadow-sm")}>
          <span className="truncate">{t.label}</span><Count n={t.count} />
        </Link>
      ))}
    </nav>
  );
  return (
    <nav aria-label={label} className="flex gap-6 overflow-x-auto border-b border-line">
      {items.map((t) => (
        <Link key={t.href} href={t.href} scroll={false} aria-current={t.active ? "page" : undefined}
          className={cn("flex min-h-12 items-center gap-1.5 whitespace-nowrap border-b-[3px] border-transparent font-medium text-ink-3",
            t.active && "border-primary font-semibold text-ink")}>
          {t.label}<Count n={t.count} />
        </Link>
      ))}
    </nav>
  );
}

export function Chips({ label, items }: { label: string; items: { href: string; label: string; active: boolean; count?: number }[] }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {items.map((c) => (
        <Link key={c.href} href={c.href} scroll={false} aria-current={c.active ? "true" : undefined}
          className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium text-ink",
            c.active ? "border-primary bg-primary-soft" : "border-border-strong bg-surface")}>
          {c.active && <Check size={14} aria-hidden />}{c.label}
          {c.count !== undefined && <span className="font-mono text-xs text-ink-3">{c.count}</span>}
        </Link>
      ))}
    </div>
  );
}

export function Steps({ steps, label }: { steps: { label: string; state: "done" | "now" | "todo"; href?: string }[]; label: string }) {
  return (
    <nav aria-label={label} tabIndex={0} className="overflow-x-auto pb-1 focus-visible:outline-2 focus-visible:outline-focus">
      <ol className="flex items-center gap-2">
        {steps.map((s, i) => {
          const dot = (
            <span className={cn("flex size-7 flex-none items-center justify-center rounded-full border-2 text-[13px] font-bold",
              s.state === "done" && "border-ok-ink bg-ok-ink text-surface",
              s.state === "now" && "border-primary bg-primary text-on-primary",
              s.state === "todo" && "border-border-strong text-ink-3")}>
              {s.state === "done" ? <Check size={14} strokeWidth={3} aria-hidden /> : i + 1}
            </span>
          );
          const text = <span className={cn("whitespace-nowrap text-sm", s.state === "now" ? "font-semibold text-ink" : s.state === "done" ? "text-ok-ink" : "text-ink-3")}>{s.label}</span>;
          return (
            <li key={s.label} aria-current={s.state === "now" ? "step" : undefined} className="flex items-center gap-2">
              {i > 0 && <span aria-hidden className={cn("h-0.5 w-6 flex-none", steps[i - 1].state === "done" ? "bg-ok-ink" : "bg-line")} />}
              {s.href && s.state === "done" ? <Link href={s.href} className="flex items-center gap-2">{dot}{text}</Link> : <span className="flex items-center gap-2">{dot}{text}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

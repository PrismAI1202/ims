import Link from "next/link";
import { Check, ChevronRight, type LucideIcon } from "lucide-react";
import { buttonClass } from "./button";
import { cn } from "./cn";
import { StatusBadge, type Tone } from "./status";

const card = "flex min-w-0 flex-col gap-3 rounded-[10px] border border-line bg-surface p-4 shadow-sm";

export function TaskCard({ icon: Icon, title, meta = [], urgency, action, href }: {
  icon: LucideIcon; title: string; meta?: string[]; urgency?: { tone: Tone; label: string };
  action?: { href: string; label: string; primary?: boolean }; href?: string;
}) {
  const head = (
    <div className="flex items-start gap-3">
      <span className="flex size-10 flex-none items-center justify-center rounded-[10px] bg-primary-soft text-primary-ink"><Icon size={20} aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[17px] font-semibold leading-6 [overflow-wrap:anywhere]">{title}</h3>
        {meta.length > 0 && <div className="flex flex-wrap gap-x-4 text-sm text-ink-3">{meta.map((m) => <span key={m}>{m}</span>)}</div>}
        {urgency && <div className="mt-1.5"><StatusBadge tone={urgency.tone}>{urgency.label}</StatusBadge></div>}
      </div>
      {!action && href && <ChevronRight size={20} aria-hidden className="mt-2 flex-none text-ink-3" />}
    </div>
  );
  if (!action && href) return <Link href={href} className={cn(card, "hover:border-border-strong")}>{head}</Link>;
  return (
    <section className={card}>
      {head}
      {action && <Link href={action.href} className={buttonClass({ variant: action.primary ? "primary" : "secondary", block: true })}>{action.label}</Link>}
    </section>
  );
}

export function ApprovalCard({ kind, title, facts, reason, limitNote, urgency, approve, sendBack }: {
  kind: string; title: string; facts: { label: string; value: React.ReactNode }[]; reason?: React.ReactNode; limitNote?: React.ReactNode;
  urgency?: { tone: Tone; label: string }; approve: React.ReactNode; sendBack: React.ReactNode;
}) {
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{kind}</div>
          <h3 className="text-[17px] font-semibold leading-6 [overflow-wrap:anywhere]">{title}</h3>
        </div>
        {urgency && <StatusBadge tone={urgency.tone}>{urgency.label}</StatusBadge>}
      </div>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-3">
        {facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{f.label}</dt>
            <dd className="[overflow-wrap:anywhere]">{f.value}</dd>
          </div>
        ))}
      </dl>
      {reason && <div className="rounded-[10px] bg-info-bg px-3 py-2.5 text-[15px] text-info-ink">{reason}</div>}
      {limitNote && <div className="text-sm text-ink-3">{limitNote}</div>}
      <div className="flex gap-2 [&>*:first-child]:flex-1 [&>*:last-child]:flex-[2]">{sendBack}{approve}</div>
    </section>
  );
}

export function LotCard({ lot, name, source, qty, unit, location, status, hint, journey, actions, labels = { lot: "Lot", location: "Location" } }: {
  lot: string; name: string; source?: string; qty: string; unit: string; location: string; status: { tone: Tone; label: string };
  hint?: { tone: Tone; label: string }; journey: { label: string; state: "done" | "now" | "todo" }[]; actions?: React.ReactNode;
  labels?: { lot: string; location: string };
}) {
  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{labels.lot}</div>
          <div className="truncate font-mono text-lg font-medium">{lot}</div>
        </div>
        <StatusBadge tone={status.tone} size="lg">{status.label}</StatusBadge>
      </div>
      <div><div className="font-semibold [overflow-wrap:anywhere]">{name}</div>{source && <div className="text-sm text-ink-3">{source}</div>}</div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="font-mono text-[32px] font-semibold leading-9 tabular-nums">{qty}<small className="ml-1 text-base font-medium text-ink-2">{unit}</small></div>
        <div className="text-right"><div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{labels.location}</div><b>{location}</b></div>
      </div>
      {hint && <div><StatusBadge tone={hint.tone}>{hint.label}</StatusBadge></div>}
      <ol className="flex flex-wrap items-center gap-1.5 text-[13px] text-ink-3">
        {journey.map((j, i) => (
          <li key={j.label} aria-current={j.state === "now" ? "step" : undefined} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden>›</span>}
            <span className={cn(j.state === "done" && "inline-flex items-center gap-1 font-semibold text-ok-ink", j.state === "now" && "font-semibold text-ink")}>
              {j.state === "done" && <Check size={14} aria-hidden />}{j.label}
            </span>
          </li>
        ))}
      </ol>
      {actions && <div className="flex gap-2 [&>*]:flex-1">{actions}</div>}
    </section>
  );
}

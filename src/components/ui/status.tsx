"use client";

import { CheckCircle2, Clock, FileText, Info, XCircle, AlertTriangle, type LucideIcon } from "lucide-react";
import { cn } from "./cn";

import { TONE_CLASS, type Tone } from "./tones";

export { TONE_CLASS, type Tone };

const TONE_ICON: Record<Tone, LucideIcon> = { ok: CheckCircle2, warn: Clock, danger: XCircle, info: Info, neutral: FileText };

/** One or two words of state, always with an icon. Colours mean status only. */
export function StatusBadge({ tone, children, icon, size = "md" }: { tone: Tone; children: React.ReactNode; icon?: LucideIcon; size?: "md" | "lg" }) {
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-md font-semibold", TONE_CLASS[tone],
      size === "lg" ? "px-3 py-1.5 text-base" : "px-2 py-0.5 text-sm")}>
      <Icon size={size === "lg" ? 20 : 16} aria-hidden className="flex-none" />
      <span className="truncate">{children}</span>
    </span>
  );
}

export function Alert({ tone, title, children, action, icon }: { tone: Exclude<Tone, "neutral">; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; icon?: LucideIcon }) {
  const Icon = icon ?? (tone === "warn" ? AlertTriangle : TONE_ICON[tone]);
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-[10px] px-4 py-3 text-[15px] leading-[22px]", TONE_CLASS[tone])}>
      <Icon size={20} aria-hidden className="mt-0.5 flex-none" />
      <div className="min-w-0 flex-1"><b className="block">{title}</b>{children}</div>
      {action && <div className="flex-none font-semibold underline">{action}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <span className="flex size-14 items-center justify-center rounded-[10px] bg-primary-soft text-primary-ink"><Icon size={24} aria-hidden /></span>
      <b>{title}</b>
      {children && <p className="max-w-sm text-sm text-ink-3">{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-md bg-surface-sunken", className)} />;
}

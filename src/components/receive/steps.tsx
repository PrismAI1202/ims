import Link from "next/link";
import { Check } from "lucide-react";
import { cn } from "@/components/ui/cn";

export type Step = "arrival" | "iqc" | "grn";
export interface StepItem { key: Step; label: string; note: string; done: boolean; /** Left out: it can't be opened yet. */ href?: string }

/** Where a delivery is: arrival, IQC, GRN. A step that can be opened is a link. */
export function DeliverySteps({ items, open }: { items: StepItem[]; open: Step | null }) {
  return (
    <nav aria-label="Steps of this delivery">
      <ol className="grid grid-cols-3 items-stretch gap-1 rounded-[10px] bg-surface-sunken p-1">
        {items.map((s, i) => {
          const on = s.key === open, body = (
            <>
              <span aria-hidden className={cn("flex size-7 flex-none items-center justify-center rounded-full text-sm font-semibold", on ? "bg-on-primary text-primary-ink" : s.done ? "bg-ok-ink text-surface" : "border border-border-strong bg-surface text-ink-2")}>{s.done ? <Check size={16} strokeWidth={3} /> : i + 1}</span>
              <span className="min-w-0"><span className="block truncate text-[15px] font-semibold">{s.label}{s.done && <span className="sr-only">, done</span>}</span><span className={cn("block text-sm sm:truncate max-sm:[overflow-wrap:anywhere]", on ? "text-on-primary/85" : "text-ink-2")}>{s.note}</span></span>
            </>
          );
          const cls = cn("flex h-full min-h-14 min-w-0 items-center gap-2.5 rounded-lg px-3 py-2 max-sm:flex-col max-sm:items-start max-sm:gap-1", on ? "bg-primary text-on-primary" : "text-ink");
          return <li key={s.key} className="min-w-0">{s.href ? <Link href={s.href} scroll={false} aria-current={on ? "step" : undefined} className={cn(cls, !on && "hover:bg-surface")}>{body}</Link> : <span aria-current={on ? "step" : undefined} className={cls}>{body}</span>}</li>;
        })}
      </ol>
    </nav>
  );
}

/** Name over value, in a row. */
export const Facts = ({ items }: { items: [string, React.ReactNode][] }) => (
  <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
    {items.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-ink-2">{k}</dt><dd className="text-[15px] font-semibold [overflow-wrap:anywhere]">{v || "—"}</dd></div>)}
  </dl>
);

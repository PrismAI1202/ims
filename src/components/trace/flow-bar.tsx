import { cn } from "@/components/ui/cn";
import type { FlowPart } from "@/lib/trace";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const FILL: Record<FlowPart["key"], string> = {
  shipped: "bg-ok", store: "bg-primary", process: "bg-primary/45", rejected: "bg-danger",
  other: "bg-surface [background-image:repeating-linear-gradient(45deg,var(--border-strong)_0_3px,transparent_3px_6px)]",
};

/** Where the parts are, as one bar. Every piece is named and counted under it, so the colours are never the only sign. */
export function FlowBar({ parts, label = "Where the parts are" }: { parts: { key: FlowPart["key"]; label: string; qty: number }[]; label?: string }) {
  if (parts.length === 0) return null;
  const words = parts.map((p) => `${n(p.qty)} ${p.label}`).join(", ");
  return (
    <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:gap-6 print:flex-col print:items-stretch">
      <div role="img" aria-label={`${label}: ${words}`} className="trace-fill flex h-3 flex-none gap-0.5 lg:min-w-0 lg:flex-1 print:flex-none overflow-hidden rounded-full print:[print-color-adjust:exact]">
        {parts.map((p) => <span key={p.key} className={cn("min-w-1 print:[print-color-adjust:exact]", FILL[p.key])} style={{ flex: `${p.qty} 1 0` }} />)}
      </div>
      <div aria-hidden className="flex flex-wrap lg:max-w-[65%] gap-x-6 gap-y-1.5">
        {parts.map((p) => (
          <span key={p.key} className="inline-flex items-baseline gap-1.5">
            <span className={cn("size-3 flex-none self-center rounded-full print:[print-color-adjust:exact]", FILL[p.key])} />
            <span className="text-base font-semibold lg:text-[19px]">{n(p.qty)}</span><span className="text-sm text-ink-2">{p.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

import { cn } from "@/components/ui/cn";
import { stockScale } from "@/lib/grade-groups";

export const num = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** What is in stock against the minimum, to one scale: a bar that stops before the mark is short. */
export function StockBar({ onHand, min, uom, large = false }: { onHand: number; min: number; uom: string; large?: boolean }) {
  const { fill, mark, low } = stockScale(onHand, min);
  return (
    <span className="flex min-w-0 flex-col gap-2">
      <span className={cn("font-semibold", large ? "text-2xl" : "text-[15px]", low && "text-danger-ink")}>{num(onHand)} {uom}<span className="text-sm font-normal text-ink-2"> in stock</span></span>
      <span role="img" aria-label={`${num(onHand)} ${uom} in stock, ${min > 0 ? `minimum ${num(min)}` : "no minimum set"}`} className="relative block h-2.5 rounded-full bg-line">
        <span className={cn("absolute inset-y-0 left-0 rounded-full", low ? "bg-danger" : "bg-primary")} style={{ width: `${fill}%` }} />
        {mark !== null && <span className="absolute -inset-y-[5px] w-[3px] rounded-full bg-ink" style={{ left: `${mark}%` }} />}
      </span>
      <span aria-hidden className="text-sm text-ink-2">{min > 0 ? `Minimum ${num(min)}` : "No minimum set"}</span>
    </span>
  );
}

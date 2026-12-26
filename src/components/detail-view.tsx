import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { btnSecondaryCls } from "@/components/flash";
import { cn } from "@/components/ui/cn";

/**
 * A detail screen that takes the list's place on the page, as in the Store incharge design: the page header and tabs stay, the list
 * card is swapped for this one, and "‹ Back to …" returns to the list. Used instead of a side panel for MR slips, Count & label,
 * returns and receiving. `accent` gives the design's 2px outline for a step that changes stock.
 */
export function DetailView({ back, backLabel, title, subtitle, right, accent = false, children }: {
  back: string; backLabel: string; title: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode; accent?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={typeof title === "string" ? title : undefined}
      className={cn("space-y-4 rounded-xl bg-surface p-4 shadow-sm md:p-5", accent ? "border-2 border-info-ink" : "border border-line")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href={back} scroll={false} className={cn(btnSecondaryCls, "gap-1.5")}>
          <ChevronLeft size={16} aria-hidden />{backLabel}
        </Link>
        <h2 className="text-[17px] font-semibold">{title}</h2>
        {subtitle && <span className="text-[13px] text-ink-3">{subtitle}</span>}
        {right && <span className="ml-auto">{right}</span>}
      </div>
      {children}
    </section>
  );
}

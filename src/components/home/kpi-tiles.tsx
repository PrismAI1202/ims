import Link from "next/link";
import { Explain } from "@/components/info-tip";
import { Eyebrow } from "@/components/ui";
import { TONE_CLASS } from "@/components/ui/tones";
import { cn } from "@/components/ui/cn";
import type { Tone } from "@/components/ui/tones";

export interface KpiTile { key: string; label: string; value: string; sub: string; tone: Tone; needsYou: boolean; href: string }

/**
 * KPI tiles in the Planner's "Today" style: a red tile is waiting on you and carries the "Needs you" tag; the rest are the number.
 * Tiles keep the order given (the store incharge's six follow the order of the work).
 */
export function KpiTiles({ title, kpis, label = title }: { title: string; kpis: KpiTile[]; label?: string }) {
  const waiting = kpis.filter((k) => k.needsYou).length;
  return (
    <section className="space-y-2" aria-label={label}>
      <div className="flex items-baseline justify-between gap-2">
        <Eyebrow>{title}</Eyebrow>
        <span className={cn("text-xs font-semibold", waiting ? "text-danger-ink" : "text-ok-ink")}>
          {waiting ? `${waiting} need${waiting === 1 ? "s" : ""} you` : "Business as usual"}
        </span>
      </div>
      <ul className={cn("grid grid-cols-2 gap-3", kpis.length === 5 ? "md:grid-cols-3 xl:grid-cols-5" : kpis.length === 4 ? "md:grid-cols-4" : "md:grid-cols-3 xl:grid-cols-6")}>
        {kpis.map((k) => (
          <li key={k.key} className="relative">
            <Link href={k.href} className={cn("flex h-full min-h-28 flex-col justify-between gap-2 rounded-[10px] px-3 py-2.5 text-left", TONE_CLASS[k.tone])}>
              <span className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold">{k.label}</span>
                {k.needsYou && <span className="rounded bg-danger px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Needs you</span>}
              </span>
              <span>
                <span className="block font-display text-[28px] font-extrabold leading-none">{k.value}</span>
                <span className="mt-1 block text-xs opacity-85">{k.sub}</span>
              </span>
            </Link>
            <span className="absolute bottom-2.5 right-2.5 leading-none"><Explain word={k.label} /></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Explain } from "@/components/info-tip";
import { CustomerPoDrafts } from "@/components/customer-po-drafts";
import { draftPos } from "@/server/services/customer-po";
import { plannerKpis } from "@/server/services/planner-kpis";
import { Card, Eyebrow, Mono, ProgressBar } from "@/components/ui";
import { TONE_CLASS } from "@/components/ui/tones";
import { cn } from "@/components/ui/cn";
import type { Kpi, MachineLoad } from "@/lib/planner-kpis";

// The Planner's "Today": KPI tiles in place of the Needs you list. A red tile is something waiting on the planner and comes first;
// the others are just the number. Below them, every machine's load this week, so idle and full machines are seen at a glance.

// Same data for every planner, so the user prop (every widget gets one) is not used.
export async function PlannerKpis(): Promise<React.ReactNode> {
  const [{ kpis, load }, drafts] = await Promise.all([plannerKpis(), draftPos()]);
  // Only the drafts the admin has answered about: the planner can go on with those.
  const answered = drafts.filter((d) => d.rejected.length > 0 || (d.asked && d.ready));
  return <><PlannerKpisView kpis={kpis} load={load} /><CustomerPoDrafts drafts={answered} title="Customer POs to go on with" /></>;
}

export function PlannerKpisView({ kpis, load }: { kpis: Kpi[]; load: MachineLoad }) {
  const waiting = kpis.filter((k) => k.needsYou).length;
  return (
    <section className="space-y-2" aria-label="Today">
      <div className="flex items-baseline justify-between gap-2">
        <Eyebrow>Today</Eyebrow>
        <span className={cn("text-xs font-semibold", waiting ? "text-danger-ink" : "text-ok-ink")}>
          {waiting ? `${waiting} need${waiting === 1 ? "s" : ""} you` : "Business as usual"}
        </span>
      </div>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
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
      {load.rows.length > 0 && (
        <Card className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">Machines, next 7 days</h3>
            <Link href="/planning" className="flex items-center gap-0.5 text-xs font-semibold text-accent">Open plan <ChevronRight size={14} aria-hidden /></Link>
          </div>
          <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Machine load">
            {load.rows.map((m) => (
              <li key={m.code} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 text-xs">
                <Mono className="font-semibold">{m.code}</Mono>
                <ProgressBar value={m.jobDays} max={Math.max(m.days - m.blockedDays, 1)} color={m.jobDays === 0 ? "var(--warn-ink)" : "var(--primary)"} />
                <span className={cn("w-28 text-right", m.jobDays === 0 ? "font-semibold text-warn-ink" : "text-ink-3")}>
                  {m.jobDays === 0 ? "Idle" : `${m.jobDays}/${m.days - m.blockedDays} days`}{m.blockedDays ? ` · ${m.blockedDays} PM/trial` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

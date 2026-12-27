import Link from "next/link";
import { TriangleAlert, Truck } from "lucide-react";
import { can, canView } from "@/server/auth/permissions";
import { jobsAtRisk } from "@/server/services/plan-deliveries";
import { shortText, waitText } from "@/lib/plan-materials";
import { fmtDay } from "@/lib/plant-time";
import { Card, SectionTitle } from "@/components/ui";
import type { HomeProps } from "./types";

const SHOWN = 5;
const n = (x: number) => x.toLocaleString("en-IN");

/** On Home for the planner, the store incharge and production alike: the planned jobs a late delivery would stop. Not there when no job depends on one. */
export async function PlanRisks({ user }: Pick<HomeProps, "user">) {
  if (!can(user, "plan.manage") && !can(user, "po.approve") && !canView(user, "production")) return null;
  const jobs = await jobsAtRisk();
  if (jobs.length === 0) return null;
  const stops = jobs.filter((j) => j.short.length > 0), orders = canView(user, "orders");
  const row = (j: (typeof jobs)[number]) => {
    const bad = j.short.length > 0;
    return (
      <li key={j.id} className="flex items-start gap-2.5 border-t border-line px-3 py-2.5 text-sm first:border-t-0">
        {bad ? <TriangleAlert size={18} aria-hidden className="mt-0.5 flex-none text-danger-ink" /> : <Truck size={18} aria-hidden className="mt-0.5 flex-none text-warn-ink" />}
        <span className="min-w-0">
          <span className="block"><b className="font-semibold">{j.name}</b> on {j.machine}, {n(j.qty)} pcs, {j.start <= new Date().getTime() ? "started" : "starts"} {fmtDay(j.start)}</span>
          {bad && <span className="block text-[13px] text-danger-ink">Can’t run. {j.short.map((s) => `${shortText(s)}${!s.from && s.orders.length === 0 ? "; not ordered" : ""}`).join(". ")}.</span>}
          {j.waits.map((w, i) => (
            <span key={i} className="block text-[13px] text-ink-2">Waits for {orders && w.po ? <Link href={`/purchase/${w.po.id}`} className="font-semibold text-accent hover:underline">{waitText(w)}</Link> : waitText(w)}</span>
          ))}
        </span>
      </li>
    );
  };
  return (
    <Card className="space-y-3">
      <div>
        <SectionTitle>Planned jobs without their material yet</SectionTitle>
        <p className="text-[13px] text-ink-3">{stops.length > 0 && <b className="font-semibold text-danger-ink">{stops.length} can’t run as things stand. </b>}{jobs.length > stops.length && `${jobs.length - stops.length} wait${jobs.length - stops.length === 1 ? "s" : ""} for a delivery and will fail if it is late.`}</p>
      </div>
      <ul className="overflow-hidden rounded-xl border border-line">{jobs.slice(0, SHOWN).map(row)}</ul>
      {jobs.length > SHOWN && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-accent">Show {jobs.length - SHOWN} more</summary>
          <ul className="mt-2 overflow-hidden rounded-xl border border-line">{jobs.slice(SHOWN).map(row)}</ul>
        </details>
      )}
    </Card>
  );
}

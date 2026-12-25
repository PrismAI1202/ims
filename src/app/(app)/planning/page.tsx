import { can, canView } from "@/server/auth/permissions";
import { requireView } from "@/server/auth/guard";
import { planBoard } from "@/server/services/planning";
import { jobOutcomes, unseenChanges } from "@/server/services/job-run";
import { FloorChanges } from "@/components/planning/floor-changes";
import { PlanBoard } from "@/components/planning/board";
import { VIEWS, type PlanView } from "@/components/planning/views";
import { plantDay } from "@/lib/plant-time";

export const instant = false;

// The machine plan. The board is one client component: it works out times with the same functions as the server (lib/machine-plan.ts).
export default async function PlanningPage({ searchParams }: { searchParams: Promise<{ view?: string; from?: string; ok?: string; error?: string }> }) {
  const user = await requireView("planning");
  const sp = await searchParams;
  const now = new Date();
  const view: PlanView = sp.view && sp.view in VIEWS ? (sp.view as PlanView) : "3days";
  const valid = sp.from && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) && !Number.isNaN(Date.parse(sp.from));
  const data = await planBoard(valid ? sp.from! : plantDay(now.getTime()), VIEWS[view].days, undefined, now);
  const manage = can(user, "plan.manage");
  const [outcomes, changes] = await Promise.all([jobOutcomes(data.ctx.runs.filter((r) => r.kind === "JOB" && r.start <= now.getTime()).map((r) => r.id)), manage ? unseenChanges() : []]);
  return <PlanBoard data={data} outcomes={outcomes} news={<FloorChanges key="news" changes={changes} />} view={view} manage={manage} demandLink={canView(user, "demand")} flash={{ ok: sp.ok, error: sp.error }} />;
}

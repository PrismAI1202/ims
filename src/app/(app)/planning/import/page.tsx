import { requirePermission, requireView } from "@/server/auth/guard";
import { planContext, planJobs } from "@/server/services/planning";
import { ImportPlan } from "@/components/planning/import-plan";

export const instant = false;

export default async function ImportPlanPage() {
  await requireView("planning");
  await requirePermission("plan.manage");
  const now = new Date();
  const [ctx, { poWeeks }] = await Promise.all([planContext(undefined, now), planJobs(undefined, now)]);
  return <ImportPlan ctx={ctx} poWeeks={poWeeks} />;
}

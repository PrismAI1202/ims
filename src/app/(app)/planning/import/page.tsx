import { requirePermission, requireView } from "@/server/auth/guard";
import { planContext, planJobs, planMaterials, withReady } from "@/server/services/planning";
import { ImportPlan } from "@/components/planning/import-plan";

export const instant = false;

export default async function ImportPlanPage() {
  await requireView("planning");
  await requirePermission("plan.manage");
  const now = new Date();
  const [ctx, { poWeeks }, materials] = await Promise.all([planContext(undefined, now), planJobs(undefined, now), planMaterials(undefined, now)]);
  return <ImportPlan ctx={withReady(ctx, materials)} poWeeks={poWeeks} materials={materials} />;
}

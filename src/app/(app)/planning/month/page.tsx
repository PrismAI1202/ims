import { redirect } from "next/navigation";
import { requireView } from "@/server/auth/guard";

export const instant = false;

// Month planning is the month view of the machine plan; old links keep working.
export default async function MonthPlanningPage() {
  await requireView("planning");
  redirect("/planning?view=month");
}

import { CalendarRange } from "lucide-react";
import { requireView } from "@/server/auth/guard";
import { PageHeader } from "@/components/ui";
import { ComingSoon } from "@/components/coming-soon";

export const instant = false;

// Placeholder: the Planner's Home links here. Next step is the suggested month plan.
export default async function MonthPlanningPage() {
  await requireView("planning");
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="PLANNING" title="Month Planning" subtitle="A suggested plan for the month from the customer POs and their deadlines" />
      <ComingSoon icon={CalendarRange} title="Month Planning is coming soon" points={[
        "Read every open customer PO and its week-wise delivery schedule",
        "Suggest which part runs on which machine, and when, to meet each deadline",
        "Let you accept or change the suggestions, then send them to the Plan",
        "Show each PO as not scheduled, partly scheduled or scheduled",
      ]} />
    </div>
  );
}

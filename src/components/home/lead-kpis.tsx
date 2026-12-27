import { KpiTiles } from "./kpi-tiles";
import { leadHomeData } from "./lead-data";

// The production lead's "Today", in the Planner's tiles: material to ask for, machines behind the plan, moulds to service, and the day's parts.
export async function LeadKpis(): Promise<React.ReactNode> {
  return <KpiTiles title="Today" kpis={(await leadHomeData()).kpis} />;
}

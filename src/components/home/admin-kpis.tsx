import { inbox } from "@/server/services/inbox";
import { plantOverview } from "@/server/services/home";
import { pipeline } from "@/server/services/admin-home";
import { adminKpis } from "@/lib/admin-home";
import { KpiTiles } from "./kpi-tiles";
import type { HomeProps } from "./types";

// The admin's "Today": the same tiles as the other roles. Red is what the admin decides (prices, PO price notes, BOMs, counts), then OEE and
// the biggest stop, then the four hand-overs: required from store, pending for moulding, blocked by QA, ready for dispatch.
export async function AdminKpis({ user }: HomeProps): Promise<React.ReactNode> {
  const [tasks, o, flow] = await Promise.all([inbox(user), plantOverview(), pipeline()]);
  return <KpiTiles title="Today" kpis={adminKpis(tasks, { oee: o.oee, oeeLabel: o.label, topStop: o.topStop }, flow)} />;
}

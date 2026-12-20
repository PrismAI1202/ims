import { can } from "@/server/auth/permissions";
import { qualityKpis } from "@/server/services/quality-home";
import { STAGE_LABEL } from "@/server/services/quality";
import { qualityHref, qualityTabs, tabOfStage } from "@/lib/quality-tabs";
import { KpiTiles } from "./kpi-tiles";
import type { HomeProps } from "./types";

const n = (x: number) => x.toLocaleString("en-IN");

// QA's "Today": what waits at each check, with the share that failed it over the last 30 days in the same tile.
export async function QualityKpis({ user }: HomeProps): Promise<React.ReactNode> {
  const tabs = qualityTabs(user.permissions).filter((t) => t !== "inward" || can(user, "qc.inspect"));
  if (tabs.length === 0) return null;
  const kpis = (await qualityKpis()).filter((k) => tabs.includes(tabOfStage(k.stage)));
  return (
    <KpiTiles title="Today" kpis={kpis.map((k) => ({
      key: k.stage, label: `Pending ${STAGE_LABEL[k.stage]}`, value: n(k.pending), href: qualityHref(tabOfStage(k.stage)),
      sub: k.failPct === null ? `No ${k.unit} checked in 30 days` : `${k.failPct}% failed in 30 days (${n(k.failed)} of ${n(k.checked)} ${k.unit})`,
      tone: k.pending > 0 ? "danger" : "ok", needsYou: k.pending > 0,
    }))} />
  );
}

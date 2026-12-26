import { KpiTiles } from "./kpi-tiles";
import { storeHomeData } from "./store-data";

// The store incharge's "Today": raw material against ROP (now and after today's plan), WIP waiting to be released for POs,
// MR slips to issue, issue slips with material still out, and staging. Same data for every store user.
export async function StoreKpis(): Promise<React.ReactNode> {
  const { kpis } = await storeHomeData();
  return <KpiTiles title="Today" kpis={kpis} />;
}

import type { KpiTile } from "@/components/home/kpi-tiles";

// The admin's "Today", in the tiles every other role uses: the admin's own decisions (red), how the plant is running (OEE, the biggest stop),
// then the four hand-overs where work can get stuck. Pure, so the order and wording are tested.

export interface AdminTask { key: string; title: string; sub: string; href: string; count: number; kind: "act" | "watch" }
export interface AdminPlant { oee: number | null; oeeLabel: string; topStop: { reason: string; minutes: number } | null }

const n = (x: number) => x.toLocaleString("en-IN");

/**
 * What only the admin decides: prices, PO prices off the price file, a BOM a customer PO waits for, stock counts to approve. The other roles'
 * work shows as the four hand-overs (store, moulding, QA, dispatch), each opening the screen where it is unblocked; never "Needs you".
 */
export const ADMIN_OWN = new Set(["prices", "po-amendments", "part-requests", "adjustments", "items-setup"]);

export interface Pipeline {
  store: { slips: number; late: number; cantCover: number };
  moulding: { parts: number; jobs: number; running: number; late: number };
  qa: { iqc: number; firstQc: number; finalQc: number; pdi: number; pdir: number; held: number };
  dispatch: { boxes: number; parts: number };
}

const plural = (k: number, one: string, many = `${one}s`) => `${n(k)} ${k === 1 ? one : many}`;

/** The four hand-overs, each opening the screen where it is unblocked. Red when something is stuck (late, or the store can't give it). */
export function pipelineTiles(p: Pipeline): KpiTile[] {
  const qa: [keyof Pipeline["qa"], string, string][] = [["iqc", "IQC", "/quality?tab=inward"], ["firstQc", "First QC", "/quality?tab=firstqc"], ["finalQc", "Final QC", "/quality?tab=finalqc"], ["pdi", "PDI", "/quality?tab=pdi"], ["pdir", "before loading", "/quality?tab=pdir"], ["held", "on hold", "/quality?tab=pdi"]];
  const waiting = qa.filter(([k]) => p.qa[k] > 0).sort((a, b) => p.qa[b[0]] - p.qa[a[0]]);
  const qaTotal = waiting.reduce((a, [k]) => a + p.qa[k], 0);
  return [
    {
      key: "store", label: "Required from store", value: n(p.store.slips), href: "/issue-desk", needsYou: false,
      tone: p.store.late || p.store.cantCover ? "danger" : p.store.slips ? "warn" : "ok",
      sub: !p.store.slips ? "Every MR slip is issued" : [plural(p.store.slips, "MR slip"), p.store.late && `${n(p.store.late)} late`, p.store.cantCover && `${n(p.store.cantCover)} not in stock`].filter(Boolean).join(", "),
    },
    {
      key: "moulding", label: "Pending for moulding", value: n(p.moulding.parts), href: "/production", needsYou: false,
      tone: p.moulding.late ? "danger" : p.moulding.parts ? "info" : "ok",
      sub: !p.moulding.jobs ? "Nothing planned in the next 7 days" : [`parts, ${plural(p.moulding.jobs, "job")} in 7 days`, p.moulding.running && `${n(p.moulding.running)} running`, p.moulding.late && `${n(p.moulding.late)} past their end`].filter(Boolean).join(", "),
    },
    {
      key: "qa", label: "Blocked by QA", value: n(qaTotal), href: waiting[0]?.[2] ?? "/quality", needsYou: false,
      tone: p.qa.held || p.qa.pdir ? "danger" : qaTotal ? "warn" : "ok",
      sub: qaTotal ? waiting.slice(0, 3).map(([k, label]) => `${n(p.qa[k])} ${label}`).join(", ") : "Nothing waiting at any check",
    },
    {
      key: "dispatch", label: "Ready for dispatch", value: n(p.dispatch.boxes), href: "/orders?kind=dispatch&state=active", needsYou: false,
      tone: p.dispatch.boxes ? "info" : "neutral",
      sub: p.dispatch.boxes ? `boxes, ${n(p.dispatch.parts)} parts packed and released` : "No packed box waiting",
    },
  ];
}

/** The admin's own decisions first (red), then OEE and the biggest stop, then the four hand-overs. The rest of the inbox is the other roles' to show. */
export function adminKpis(tasks: AdminTask[], plant: AdminPlant, flow: Pipeline): KpiTile[] {
  const act = tasks.filter((t) => t.count > 0 && t.kind === "act" && ADMIN_OWN.has(t.key));
  const oee = plant.oee === null ? null : Math.round(plant.oee * 100);
  return [
    ...act.map((t): KpiTile => ({ key: t.key, label: t.title, value: n(t.count), sub: t.sub, href: t.href, tone: "danger", needsYou: true })),
    { key: "oee", label: "OEE", value: oee === null ? "—" : `${oee}%`, sub: oee === null ? "No production booked yet" : plant.oeeLabel, href: "/metrics", tone: oee === null ? "neutral" : oee >= 75 ? "ok" : oee >= 60 ? "warn" : "danger", needsYou: false },
    { key: "stop", label: "Top downtime this month", value: plant.topStop ? `${n(Math.round(plant.topStop.minutes))} min` : "—", sub: plant.topStop?.reason ?? "No stops logged", href: "/metrics", tone: "neutral", needsYou: false },
    ...pipelineTiles(flow),
  ];
}

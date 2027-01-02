import { RailFrame } from "@/components/rail-frame";
import type { JobState } from "@/lib/job-materials";
import { can, canView, type Permission } from "@/server/auth/permissions";
import type { loadPlan } from "@/server/services/job-materials";
import { workOfProduction } from "@/server/services/work-counts";

interface Who { views: readonly string[]; permissions: readonly Permission[] }
/** Asking the store for material is production's own step: the view, and the permission to raise an MR slip. */
export const asksForMaterial = (user: Who) => canView(user, "requests") && can(user, "request.create");

/** Production and its parts on the left: Material requests, the plan, assembly, and what was made. The red numbers are the menu's, part by part; `jobs` and `plan` are what the page has read already. */
export async function ProductionFrame({ user, open, jobs, plan, children }: { user: Who; open: "requests" | "plan" | "assembly" | "history"; jobs?: { state: JobState }[]; plan: Awaited<ReturnType<typeof loadPlan>>; children: React.ReactNode }) {
  const work = await workOfProduction(user, undefined, { plan, jobs }), { ask } = work, s = (k: number) => (k === 1 ? "" : "s");
  const items = [
    ...(asksForMaterial(user) ? [{ key: "requests", label: "Requests", title: "Material requests", href: "/requests", note: ask ? `${ask} job${s(ask)} to ask for` : "Nothing to ask for", urgent: ask > 0, badge: ask }] : []),
    ...(canView(user, "production") ? [
      { key: "plan", label: "Scheduled", title: "Scheduled Production", href: "/production", note: work.jobs ? `${work.jobs} job${s(work.jobs)} to start, late or not answered` : "Jobs to run and mark done", urgent: work.jobs > 0, badge: work.jobs },
      { key: "assembly", label: "Assembly", title: "Assembly", href: "/production?view=assembly", note: work.assembly ? `${work.assembly} lot${s(work.assembly)} to finish or ask for` : "Say when parts are assembled", urgent: work.assembly > 0, badge: work.assembly },
      { key: "history", label: "History", title: "History", href: "/production?view=history", note: "What was made, and stops" },
    ] : []),
  ];
  return <RailFrame name="Production" open={open} items={items}>{children}</RailFrame>;
}

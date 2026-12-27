import { RailFrame } from "@/components/rail-frame";
import { canAsk } from "@/lib/ask-plan";
import type { JobState } from "@/lib/job-materials";
import { can, canView, type Permission } from "@/server/auth/permissions";

interface Who { views: readonly string[]; permissions: readonly Permission[] }
/** Asking the store for material is production's own step: the view, and the permission to raise an MR slip. */
export const asksForMaterial = (user: Who) => canView(user, "requests") && can(user, "request.create");

/** Production and its parts on the left: Material requests, the plan, assembly, and what was made. `jobs` says how many still have material to ask for. */
export function ProductionFrame({ user, open, jobs, children }: { user: Who; open: "requests" | "plan" | "assembly" | "history"; jobs: { state: JobState }[]; children: React.ReactNode }) {
  const ask = jobs.filter(canAsk).length;
  const items = [
    ...(asksForMaterial(user) ? [{ key: "requests", label: "Requests", title: "Material requests", href: "/requests", note: ask ? `${ask} job${ask === 1 ? "" : "s"} to ask for` : "Nothing to ask for", urgent: ask > 0 }] : []),
    ...(canView(user, "production") ? [
      { key: "plan", label: "Scheduled", title: "Scheduled Production", href: "/production", note: "Jobs to run and mark done" },
      { key: "assembly", label: "Assembly", title: "Assembly", href: "/production?view=assembly", note: "Say when parts are assembled" },
      { key: "history", label: "History", title: "History", href: "/production?view=history", note: "What was made, and stops" },
    ] : []),
  ];
  return <RailFrame name="Production" open={open} items={items}>{children}</RailFrame>;
}

import { RailFrame } from "@/components/rail-frame";
import { db } from "@/server/db";
import { can } from "@/server/auth/permissions";
import { bomsToFinish } from "@/server/services/bom-drafts";
import { gradesToApprove } from "@/server/services/work-counts";

/** BOMs and its two lists: the BOMs (and master BOMs), and the equivalent groups their stand-ins come from. */
export async function BomsFrame({ user, open, children }: { user: Parameters<typeof can>[0]; open: "boms" | "groups"; children: React.ReactNode }) {
  const [boms, masters, groups, finish, approve] = await Promise.all([
    db.bom.count(), db.masterBom.count(), db.equivalentGroup.count(), can(user, "bom.manage") ? bomsToFinish().then((x) => x.count) : 0, can(user, "qc.inspect") ? gradesToApprove() : 0,
  ]);
  return (
    <RailFrame name="BOMs" open={open} items={[
      { key: "boms", label: "BOMs", title: "BOMs", href: "/bom", count: boms + masters, badge: finish || undefined, note: "What goes into each part" },
      { key: "groups", label: "Groups", title: "Equivalent groups", href: "/bom/groups", count: groups, badge: approve || undefined, note: "What can stand in for what" },
    ]}>{children}</RailFrame>
  );
}

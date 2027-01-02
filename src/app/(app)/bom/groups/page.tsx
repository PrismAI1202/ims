import { db } from "@/server/db";
import { can, canView } from "@/server/auth/permissions";
import { requireView } from "@/server/auth/guard";
import { GROUP_CATEGORIES, listGroups } from "@/server/services/equivalents";
import { CrumbTail } from "@/components/breadcrumbs";
import { BomsFrame } from "@/components/bom/boms-frame";
import { Flash } from "@/components/flash";
import type { PickItem } from "@/components/equivalents/grade-items-field";
import { GroupList } from "@/components/equivalents/group-list";
import { GroupView } from "@/components/equivalents/group-view";
import { SavedMessage } from "@/components/equivalents/saved-message";

export const instant = false;

/** Materials of the kinds a group covers, with their cheapest supplier, and which of them have no group yet. */
async function pickItems(): Promise<{ items: PickItem[]; free: PickItem[] }> {
  const rows = await db.item.findMany({
    where: { active: true, category: { in: [...GROUP_CATEGORIES] } }, orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, category: true, equivalentGroup: { select: { id: true } }, prices: { where: { supplier: { active: true } }, orderBy: { price: "asc" }, take: 1, select: { supplier: { select: { name: true } } } } },
  });
  const all = rows.map((i) => ({ has: !!i.equivalentGroup, item: { id: i.id, code: i.code, name: i.name, category: i.category, supplier: i.prices[0]?.supplier.name ?? null } }));
  return { items: all.map((x) => x.item), free: all.filter((x) => !x.has).map((x) => x.item) };
}

export default async function EquivalentsPage({ searchParams }: { searchParams: Promise<{ error?: string; id?: string }> }) {
  const user = await requireView("bom");
  const { error, id } = await searchParams;
  const manage = can(user, "equivalents.manage"), review = can(user, "qc.inspect");
  const [groups, picks, suppliers] = await Promise.all([
    listGroups(), manage ? pickItems() : { items: [], free: [] },
    manage && id ? db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [],
  ]);
  const g = id ? groups.find((x) => x.id === id) : undefined;
  return (
    <BomsFrame user={user} open="groups">
      <SavedMessage />
      <Flash error={error ?? (id && !g ? "That group doesn't exist any more." : undefined)} />
      {g ? <>
        <CrumbTail items={[{ label: "Equivalent groups", href: "/bom/groups" }, { label: g.name }]} />
        <GroupView key={g.id} g={g} manage={manage} review={review} category={g.category} items={picks.items} suppliers={suppliers} />
      </> : <GroupList groups={groups} manage={manage} masters={canView(user, "masters")} free={picks.free} items={picks.items} />}
    </BomsFrame>
  );
}

import { Fragment } from "react";
import { requireUser } from "@/server/auth/guard";
import { WIDGET_COMPONENTS } from "@/components/home";
import { PlanRisks } from "@/components/home/plan-risks";
import { Flash } from "@/components/flash";
import { HelpButton } from "@/components/help-panel";
import { PageHeader } from "@/components/ui";
import { ScreenButtons } from "@/components/screen-buttons";
import { navFor, ownScreens } from "@/components/nav-data";

export const instant = false;

// Home is built from the blocks listed on the user's role (Settings · Roles & access), in that order.
export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; ok?: string; status?: string; dive?: string; row?: string }>;
}) {
  const user = await requireUser();
  const { error, ok, status, dive, row } = await searchParams;

  // A role whose Home has its own action buttons (Quick actions) does not also get the generic screen buttons.
  const screens = (["planner-actions", "store-actions", "lead-actions", "quality-actions", "admin-actions"] as const).some((k) => user.home.includes(k)) ? null : <ScreenButtons groups={navFor(user.views, {}, ownScreens(user))} />;

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="PLANT 2 · MOULDING SHOP"
        title={user.name ?? "Home"}
        subtitle={(user.name ?? "").toLowerCase() === user.roleName.toLowerCase() ? undefined : user.roleName}
        right={<HelpButton />}
      />
      <Flash error={error} ok={ok} />
      <PlanRisks user={user} />
      {/* "Needs you" first (what to do now), then the screen buttons (where to go); roles without it get the buttons on top. */}
      {!user.home.includes("needs-you") && screens}
      {user.home.map((key) => {
        const Widget = WIDGET_COMPONENTS[key];
        return (
          <Fragment key={key}>
            <Widget user={user} stockStatus={status} dive={dive} row={row} />
            {key === "needs-you" && screens}
          </Fragment>
        );
      })}
    </div>
  );
}

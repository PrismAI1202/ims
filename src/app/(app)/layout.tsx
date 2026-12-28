import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { navFor, ownScreens, tabsFor } from "@/components/nav-data";
import { signOutAction } from "@/components/sign-out";
import { AppShell } from "@/components/ui/app-shell";
import { can } from "@/server/auth/permissions";
import { requestsToIssue } from "@/server/services/issue-desk";

export const instant = false;

const LABELS = {
  plant: "Plant", home: "My work", search: "Scan or search PO, lot, box, heat no.", scanTitle: "Scan a label",
  scanHint: "Point the camera at a lot tag, box label or bin label.", scanLabel: "Scan",
  notifications: "Notifications", account: "Account", theme: "Theme", menu: "Main menu", signOut: "Sign out",
  themes: { system: "System", light: "Light", dark: "Dark" },
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await connection(); // session reads are request-time; opt out of prerendering
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { views, permissions, roleName, name } = session.user;
  // MR slips the store can issue now, for whoever issues them. Those waiting for stock aren't counted.
  const mr = views.includes("requests") && can(session.user, "stock.issue") ? (await requestsToIssue()).length : 0;
  const own = ownScreens(session.user);
  return (
    <AppShell plantName={process.env.PLANT_NAME ?? "Plant 2 · Moulding shop"} user={{ name: name ?? "", roleName }} permissions={permissions}
      groups={navFor(views, { requests: mr }, own)} tabs={tabsFor(views, own)} signOutAction={signOutAction} labels={LABELS}>
      {children}
    </AppShell>
  );
}

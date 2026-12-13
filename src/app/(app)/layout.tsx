import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { navFor, tabsFor } from "@/components/nav-data";
import { SignOutButton } from "@/components/sign-out";
import { AppShell } from "@/components/ui/app-shell";

export const instant = false;

const LABELS = {
  plant: "Plant", home: "My work", search: "Scan or search lot, box, heat no.", scanTitle: "Scan a label",
  scanHint: "Point the camera at a lot tag, box label or bin label.", scanLabel: "Scan",
  notifications: "Notifications", account: "Account", theme: "Theme", menu: "Main menu",
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await connection(); // session reads are request-time; opt out of prerendering
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { views, roleName, name } = session.user;
  return (
    <AppShell plantName={process.env.PLANT_NAME ?? "Plant 2 · Moulding shop"} user={{ name: name ?? "", roleName }}
      groups={navFor(views)} tabs={tabsFor(views)} signOut={<SignOutButton />} labels={LABELS}>
      {children}
    </AppShell>
  );
}

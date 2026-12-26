import { navFor, ownScreens } from "@/components/nav-data";
import { iconFor } from "@/components/ui/nav-icons";
import type { ViewKey } from "@/lib/views";
import { ActionCards, type HomeAction } from "./action-cards";
import type { HomeProps } from "./types";

// The admin's quick actions: the same screens the admin's Home buttons opened before (every screen of the role, in the menu's order),
// drawn as the other roles' action cards, each with what it is for.
export function AdminActions({ user }: HomeProps): React.ReactNode {
  const items = navFor(user.views, {}, ownScreens(user)).filter((g) => g.name !== "DEVICE").flatMap((g) => g.items);
  const actions: HomeAction[] = items.filter((n) => n.view).map((n) => ({
    href: n.href, label: n.name, sub: n.what.split(/[.;]/)[0], view: n.view as ViewKey, icon: iconFor(n.view),
  }));
  return <ActionCards user={user} actions={actions} />;
}

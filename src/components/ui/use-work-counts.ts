"use client";

import { useEffect, useState } from "react";
import type { NavGroup } from "@/components/nav-data";

type Counts = Record<string, number>;

/**
 * The menu with how much waits on each screen. The page comes with the numbers that are quick to work out; the rest are asked for after it is
 * up, again on every screen change and save (`groups` is new then), and on coming back to the tab. If that fails, the last numbers stay.
 */
export function useWorkCounts(groups: NavGroup[], path: string): { groups: NavGroup[]; counts: Counts } {
  const [counts, setCounts] = useState<Counts>({});
  useEffect(() => {
    let latest = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/v1/work-counts").then((r) => (r.ok ? r.json() : null)).then((got: Counts | null) => { if (latest && got) setCounts(got); }).catch(() => null);
    };
    load();
    document.addEventListener("visibilitychange", load);
    return () => { latest = false; document.removeEventListener("visibilitychange", load); };
  }, [groups, path]);
  return { counts, groups: groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, badge: (i.view && counts[i.view]) ?? i.badge })) })) };
}

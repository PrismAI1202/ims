"use client";

import { useEffect, useState } from "react";
import type { NavGroup } from "@/components/nav-data";
import { subscribeSaves } from "@/lib/toast";

type Counts = Record<string, number>;

/**
 * The menu with how much waits on each screen. The page comes with the numbers that are quick to work out; the rest are asked for after it is
 * up, again on every screen change and save (a save often comes back to the same screen), and on coming back to the tab. If that fails, the
 * last numbers stay.
 */
export function useWorkCounts(groups: NavGroup[], path: string): { groups: NavGroup[]; counts: Counts } {
  const [counts, setCounts] = useState<Counts>({});
  useEffect(() => {
    let last = 0; // only the answer to the newest question counts
    const load = () => {
      if (document.visibilityState !== "visible") return;
      const mine = ++last;
      fetch("/api/v1/work-counts").then((r) => (r.ok ? r.json() : null)).then((got: Counts | null) => { if (mine === last && got) setCounts(got); }).catch(() => null);
    };
    load();
    document.addEventListener("visibilitychange", load);
    const stop = subscribeSaves(load);
    return () => { last = -1; stop(); document.removeEventListener("visibilitychange", load); };
  }, [groups, path]);
  return { counts, groups: groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, badge: (i.view && counts[i.view]) ?? i.badge })) })) };
}

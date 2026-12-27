"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { fmtMoment } from "@/lib/plant-time";
import { toast } from "@/lib/toast";
import type { PlanChangeRow } from "@/server/services/job-run";
import { seenAction } from "@/app/(app)/planning/actions";

/** What production changed on the plan since the planner last looked, with the reason. */
export function FloorChanges({ changes }: { changes: PlanChangeRow[] }) {
  const [busy, start] = useTransition();
  if (changes.length === 0) return null;
  // One line until opened, so the plan stays at the top of the screen.
  return (
    <details className="group mb-4 rounded-xl border border-line bg-surface">
      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
        <span><b className="font-semibold">Production changed {changes.length === 1 ? "1 job" : `the plan ${changes.length} times`}</b> <span className="text-ink-3">since you last looked.</span> <span className="font-semibold text-accent group-open:hidden">Show</span><span className="hidden font-semibold text-accent group-open:inline">Hide</span></span>
        <Button size="sm" variant="secondary" loading={busy} onClick={(e) => { e.preventDefault(); start(async () => { const r = await seenAction(changes.map((c) => c.id)); if ("ok" in r) toast(r.ok); }); }}>Mark as seen</Button>
      </summary>
      <ul className="max-h-64 divide-y divide-line overflow-y-auto border-t border-line px-4 text-sm" aria-label="Changes from production">
        {changes.map((c) => (
          <li key={c.id} className="grid gap-x-4 gap-y-0.5 py-2 md:grid-cols-[11rem_minmax(0,1fr)_auto]">
            <span className="font-semibold">{c.machine}, {c.part}</span>
            <span>{c.what}. <span className="text-ink-2">Reason: {c.reason}</span></span>
            <span className="text-[13px] text-ink-3">{c.who}, {fmtMoment(c.at)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

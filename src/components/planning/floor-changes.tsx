"use client";

import { useTransition } from "react";
import { Card } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { fmtMoment } from "@/lib/plant-time";
import type { PlanChangeRow } from "@/server/services/job-run";
import { seenAction } from "@/app/(app)/planning/actions";

/** What production changed on the plan since the planner last looked, with the reason. */
export function FloorChanges({ changes }: { changes: PlanChangeRow[] }) {
  const [busy, start] = useTransition();
  if (changes.length === 0) return null;
  return (
    <Card className="mb-4 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Production changed {changes.length === 1 ? "1 job" : `the plan ${changes.length} times`}</h2>
        <Button size="sm" variant="secondary" loading={busy} onClick={() => start(async () => { await seenAction(changes.map((c) => c.id)); })}>Mark as seen</Button>
      </div>
      <ul className="max-h-64 divide-y divide-line overflow-y-auto text-sm" aria-label="Changes from production">
        {changes.map((c) => (
          <li key={c.id} className="grid gap-x-4 gap-y-0.5 py-2 md:grid-cols-[11rem_minmax(0,1fr)_auto]">
            <span className="font-semibold">{c.machine}, {c.part}</span>
            <span>{c.what}. <span className="text-ink-2">Reason: {c.reason}</span></span>
            <span className="text-[13px] text-ink-3">{c.who}, {fmtMoment(c.at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

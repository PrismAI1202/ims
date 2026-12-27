"use client";

import { useState } from "react";
import { btnSecondaryCls } from "@/components/flash";
import { Form } from "@/components/form";
import { num } from "@/components/partners/format";
import { Badge, Card, Mono } from "@/components/ui";
import type { JobRequest } from "@/lib/job-materials";
import type { JobRow } from "@/server/services/job-materials";
import { askStore, cancelAsk, changeAsk } from "@/app/(app)/requests/actions";
import { AskPanel, type StoreItem } from "./ask-panel";
import { purposeOf, REQUEST_STATUS as STATUS, unit } from "./wording";

/** A run's MR slips, as many as it takes, each open to change until the store has given it all; and the next one. */
export function RunMaterials({ job, back, items, edit }: { job: JobRow; back: string; items: StoreItem[]; /** The slip to open for changes. */ edit?: string }) {
  const [editing, setEditing] = useState(edit), slip = job.requests.find((r) => r.id === editing && r.status !== "ISSUED");
  const [more, setMore] = useState(job.requests.length === 0 || job.lines.some((l) => l.ask > 0));
  return (
    <>
      {job.requests.length > 0 && (
        <Card className="space-y-2">
          <h3 className="font-semibold">MR slips of this run</h3>
          <ul className="divide-y divide-line border-t border-line">
            {job.requests.map((r) => <Slip key={r.id} r={r} back={back} open={r.id === slip?.id} onEdit={() => setEditing(r.id)} />)}
          </ul>
        </Card>
      )}
      {slip ? <AskPanel key={slip.id} job={job} items={items} action={changeAsk} from={back} editing={slip} onCancel={() => setEditing(undefined)} />
        : more ? <AskPanel key="new" job={job} items={items} action={askStore} from={back} />
          : <button type="button" onClick={() => setMore(true)} className={btnSecondaryCls}>Make another slip</button>}
    </>
  );
}

function Slip({ r, back, open, onEdit }: { r: JobRequest; back: string; open: boolean; onEdit: () => void }) {
  return (
    <li className="space-y-1.5 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Mono className="font-semibold">{r.number}</Mono><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge><span className="text-[13px] text-ink-2">{purposeOf(r.lines)}</span>
        <span className="ml-auto flex gap-2">
          {r.status !== "ISSUED" && !open && <button type="button" onClick={onEdit} aria-label={`Edit ${r.number}`} className={btnSecondaryCls}>Edit</button>}
          {r.status === "OPEN" && <Form action={cancelAsk}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="from" value={back} /><button aria-label={`Cancel ${r.number}`} className={btnSecondaryCls}>Cancel</button></Form>}
        </span>
      </div>
      <p className="text-[13px] text-ink-2">{r.lines.map((l) => `${l.name ?? l.code} ${l.issued ? `${num(l.issued)} of ` : ""}${num(l.qty)} ${unit(l.uom ?? "", l.qty)}${l.issued ? " given" : ""}`).join(", ")}</p>
      {r.reason && <p className="text-[13px] text-ink-3">Reason: {r.reason}</p>}
    </li>
  );
}

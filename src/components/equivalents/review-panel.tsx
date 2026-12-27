"use client";

import { useState } from "react";
import { decideGradeAction, reopenGradeAction } from "@/app/(app)/bom/groups/actions";
import { actionButton } from "@/components/action-button";
import { Form } from "@/components/form";
import { cn } from "@/components/ui/cn";
import { Field, Textarea } from "@/components/ui/field";
import { TONE_CLASS } from "@/components/ui/tones";
import type { GradeView, GroupView } from "@/server/services/equivalents";
import { PanelBody, PanelFoot, panelForm, RadioCard, Tags } from "./group-panel";
import { orOffline } from "./offline";

const decide = orOffline(decideGradeAction), reopen = orOffline(reopenGradeAction);

const CHOICES = [
  { key: "APPROVE_ALL", title: "Approve for all parts", text: "Automotive parts may use it too", button: "Approve for all parts" },
  { key: "APPROVE_NON_AUTO", title: "Approve for non-automotive parts only", text: "Automotive parts can't use it", button: "Approve, non-automotive only" },
  { key: "REJECT", title: "Reject", text: "It can't be used", button: "Reject grade" },
];
const Reason = ({ label, hint }: { label: string; hint?: string }) => (
  <Field label={label} required htmlFor="grade-reason" hint={hint}><Textarea id="grade-reason" name="reason" required maxLength={300} rows={3} aria-label={label} /></Field>
);

/** QA's look at a waiting grade: what it must meet, its documents, and the decision, which only the last button saves. */
export function ReviewForm({ g, x }: { g: GroupView; x: GradeView }) {
  const [picked, setPicked] = useState(""), choice = CHOICES.find((c) => c.key === picked), rejecting = picked === "REJECT";
  return (
    <Form action={decide} className={panelForm}>
      <input type="hidden" name="groupId" value={g.id} /><input type="hidden" name="gradeId" value={x.id} />
      <PanelBody>
        <p className="text-[15px] text-ink-2">{x.supplierName} · for {g.name}</p>
        {x.decisionNote && <p className={cn("rounded-[10px] px-3.5 py-3 text-[15px]", TONE_CLASS.warn)}>Reopened: {x.decisionNote}</p>}
        <section className="flex flex-col gap-2"><h3 className="text-base font-semibold lg:text-[19px]">It must meet</h3><Tags values={g.spec} none="No values set" /></section>
        <section className="flex flex-col gap-2">
          <h3 className="text-base font-semibold lg:text-[19px]">Documents</h3>
          <div className="flex flex-wrap items-center gap-2">
            {x.datasheetUrl ? <a href={x.datasheetUrl} target="_blank" rel="noopener" className={actionButton("soft")}>Open datasheet</a>
              : <p className="text-[15px] text-ink-2">{x.datasheetRef ? `Datasheet: ${x.datasheetRef}` : x.itemCode ? `No datasheet. It comes from Materials: ${x.itemCode}.` : "No datasheet."}</p>}
            {x.trialUrl ? <a href={x.trialUrl} target="_blank" rel="noopener" className={actionButton("soft")}>Open trial report</a> : x.trialRef && <p className="text-[15px] text-ink-2">Trial report: {x.trialRef}</p>}
          </div>
        </section>
        <div role="radiogroup" aria-labelledby="grade-decision" className="flex flex-col gap-2">
          <h3 id="grade-decision" className="text-base font-semibold lg:text-[19px]">Your decision</h3>
          {CHOICES.map((c) => <RadioCard key={c.key} name="decision" value={c.key} checked={picked === c.key} onPick={() => setPicked(c.key)} title={c.title} text={c.text} />)}
        </div>
        {rejecting && <Reason label="Why is it rejected?" hint="Admin sees this." />}
      </PanelBody>
      <PanelFoot level={rejecting ? "risk" : "main"} busy="Saving…" disabled={!choice}>{choice?.button ?? "Choose a decision"}</PanelFoot>
    </Form>
  );
}

/** Taking a decision back, with the reason and what it stops. */
export function ReopenForm({ g, x }: { g: GroupView; x: GradeView }) {
  const boms = x.inBoms.length > 1 ? `${x.inBoms.slice(0, -1).join(", ")} and ${x.inBoms.at(-1)}` : x.inBoms[0];
  return (
    <Form action={reopen} className={panelForm}>
      <input type="hidden" name="groupId" value={g.id} /><input type="hidden" name="gradeId" value={x.id} />
      <PanelBody>
        <p className="text-[15px]">{x.status === "REJECTED" ? `Now: rejected. ${x.decisionNote ? `“${x.decisionNote}”` : "No reason recorded"}` : `Now: approved for ${x.autoApproved ? "all parts" : "non-automotive parts only"}.`}</p>
        {boms && <p className={cn("rounded-[10px] px-3.5 py-3 text-[15px]", TONE_CLASS.warn)}>Used in the BOM{x.inBoms.length > 1 ? "s" : ""} of {boms}. Its stock can&apos;t be issued until QA decides again.</p>}
        <Reason label="Why?" />
      </PanelBody>
      <PanelFoot level="risk" busy="Saving…">Reopen decision</PanelFoot>
    </Form>
  );
}

"use client";

import { useState } from "react";
import { Form } from "@/components/form";
import { btnCls, inputCls } from "@/components/flash";
import { cn } from "@/components/ui/cn";

type Action = React.ComponentProps<typeof Form>["action"];
type Choice = "done" | "time" | "notDone";
const label = "block text-[13px] font-semibold [&_input]:font-normal";

/**
 * Production · a started job: one card for where it stands. Done, Needs more time and Not done are three choices of one question;
 * each shows only what it needs (a reason, a new finish) and its own button. Reasons come from the panel's `why` list.
 */
export function JobOutcome({ job, range, left, over, defaultEnd, done, notDone, moreTime }: {
  job: string; range: string; left: number; over: boolean; defaultEnd: string; done: Action; notDone: Action; moreTime: Action;
}) {
  const [pick, setPick] = useState<Choice>(left <= 0 ? "done" : over ? "time" : "done");
  const hidden = <><input type="hidden" name="job" value={job} /><input type="hidden" name="range" value={range} /></>;
  const reason = (hint: string) => (
    <label className={label}>Reason<input name="reason" list="why" maxLength={300} autoComplete="off" placeholder={hint} className={inputCls} /></label>
  );
  const CHOICES: { key: Choice; text: string }[] = [{ key: "done", text: "Done" }, { key: "time", text: "Needs more time" }, { key: "notDone", text: "Not done" }];
  return (
    <div className="space-y-3">
      <h3 className="font-semibold">How is this job going?</h3>
      <div role="radiogroup" aria-label="How is this job going?" className="grid grid-cols-3 gap-1 rounded-xl bg-canvas p-1">
        {CHOICES.map((c) => (
          <button key={c.key} type="button" role="radio" aria-checked={pick === c.key} onClick={() => setPick(c.key)}
            className={cn("min-h-10 cursor-pointer rounded-lg px-2 text-[13px] font-semibold", pick === c.key ? "bg-white text-ink shadow-sm" : "text-ink-2 hover:text-ink")}>
            {c.text}
          </button>
        ))}
      </div>

      {pick === "done" && (
        <Form action={done} className="space-y-3">
          {hidden}
          <p className="text-[13px] text-ink-3">
            {left > 0 ? `${left.toLocaleString("en-IN")} parts are still to make. Closing it now sends them back to the planner, so say why.` : "Every planned part is booked. Close the job so the machine shows free."}
          </p>
          {left > 0 && reason("Pick one or type")}
          <button className={btnCls}>Mark done</button>
        </Form>
      )}
      {pick === "time" && (
        <Form action={moreTime} className="space-y-3">
          {hidden}
          <p className="text-[13px] text-ink-3">The job stays open until the new finish; jobs after it on this machine move later, and the planner sees why.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>New finish<input type="datetime-local" name="end" required defaultValue={defaultEnd} className={inputCls} /></label>
            {reason("Pick one or type")}
          </div>
          <button className={btnCls}>Give more time</button>
        </Form>
      )}
      {pick === "notDone" && (
        <Form action={notDone} className="space-y-3">
          {hidden}
          <p className="text-[13px] text-ink-3">The job closes without finishing. {left > 0 ? `The ${left.toLocaleString("en-IN")} parts not made go back to the planner.` : ""}</p>
          {reason("Pick one or type")}
          <button className={btnCls}>Mark not done</button>
        </Form>
      )}
    </div>
  );
}

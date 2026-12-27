"use client";

import { useState } from "react";
import { Form } from "@/components/form";
import { btnCls, inputCls } from "@/components/flash";
import { cn } from "@/components/ui/cn";

type Action = React.ComponentProps<typeof Form>["action"];
type Field = "machineId" | "start" | "qty";
/** What usually helps for each reason: those fields show first, and "Don't run it" is picked where nothing else does. */
const REASONS: { text: string; fields: Field[]; drop?: boolean }[] = [
  { text: "Machine down", fields: ["machineId", "start"] }, { text: "No material", fields: ["start", "qty"] }, { text: "Mould problem", fields: ["start"] }, { text: "No operator", fields: ["start"] },
  { text: "Quality problem", fields: ["start", "qty"], drop: true }, { text: "Power cut", fields: ["start"] }, { text: "Slow cycle", fields: ["qty"] }, { text: "Other", fields: ["machineId", "start", "qty"] },
];
const label = "block text-[13px] font-semibold [&_input]:font-normal [&_select]:font-normal";

/**
 * Production · a job that can't go as planned. The reason comes first and decides what is offered: another machine, start or quantity, or
 * not running it at all. A started job is called off from "How is this job going?", so there it only changes (`canDrop` false).
 */
export function JobChange({ job, range, machines, machineId, start, qty, made, canDrop, change, notDone }: {
  job: string; range: string; machines: { id: string; label: string; small: boolean }[]; machineId: string; /** Null once parts are made: the start is past. */ start: string | null; qty: number; made: number;
  canDrop: boolean; change: Action; notDone: Action;
}) {
  const [why, setWhy] = useState(""), [note, setNote] = useState(""), [drop, setDrop] = useState(false), [all, setAll] = useState(false);
  const picked = REASONS.find((r) => r.text === why), shows = (f: Field) => all || !!picked?.fields.includes(f) || (made > 0 && f !== "start");
  const choose = (r: (typeof REASONS)[number]) => { setWhy(r.text); setDrop(canDrop && !!r.drop); setAll(false); };
  const hiddenField = (f: Field, value: string | number) => <input type="hidden" name={f} value={value} />;
  return (
    <Form action={drop ? notDone : change} className="space-y-3">
      <input type="hidden" name="job" value={job} /><input type="hidden" name="range" value={range} />
      <div><h3 className="font-semibold">{canDrop ? "Can't run it as planned?" : "Change this job"}</h3><p className="text-[13px] text-ink-3">Say why first. The planner sees the change with your reason.</p></div>
      <div id="why-change" tabIndex={-1} role="radiogroup" aria-label="Reason" className="flex flex-wrap gap-2 outline-none">
        {REASONS.map((r) => (
          <button key={r.text} type="button" role="radio" aria-checked={why === r.text} onClick={() => choose(r)}
            className={cn("min-h-11 cursor-pointer rounded-full border-[1.5px] px-4 text-sm font-semibold", why === r.text ? "border-primary bg-primary-soft" : "border-border-strong hover:bg-surface-sunken")}>{r.text}</button>
        ))}
      </div>
      {picked && (
        <>
          <input type="hidden" name="reason" value={why === "Other" ? note : [why, note.trim()].filter(Boolean).join(": ")} />
          <label className={label}>{why === "Other" ? "What happened?" : "Details (optional)"}<input value={note} onChange={(e) => setNote(e.target.value)} required={why === "Other"} minLength={why === "Other" ? 3 : undefined} maxLength={250} autoComplete="off" className={inputCls} /></label>
          {canDrop && (
            <div role="radiogroup" aria-label="What should happen" className="grid grid-cols-2 gap-1 rounded-xl bg-canvas p-1">
              {[false, true].map((d) => <button key={String(d)} type="button" role="radio" aria-checked={drop === d} onClick={() => setDrop(d)} className={cn("min-h-10 cursor-pointer rounded-lg px-2 text-[13px] font-semibold", drop === d ? "bg-surface text-ink shadow-sm" : "text-ink-2 hover:text-ink")}>{d ? "Don't run it" : "Change the job"}</button>)}
            </div>
          )}
          {drop ? <p className="text-[13px] text-ink-2">The job closes as not done, and its {qty.toLocaleString("en-IN")} {qty === 1 ? "part goes" : "parts go"} back to the planner.</p> : (
            <>
              {made > 0 && <p className="text-[13px] text-ink-3">If you pick another machine, the {made.toLocaleString("en-IN")} parts made stay here and the rest moves.</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                {shows("machineId") ? (
                  <label className={label}>Machine<select name="machineId" defaultValue={machineId} className={inputCls}>{machines.map((m) => <option key={m.id} value={m.id} disabled={m.small}>{m.label}</option>)}</select></label>
                ) : hiddenField("machineId", machineId)}
                {start !== null && (shows("start") ? <label className={label}>Start<input type="datetime-local" name="start" required defaultValue={start} className={inputCls} /></label> : hiddenField("start", start))}
                {shows("qty") ? <label className={label}>Quantity<input name="qty" type="number" inputMode="numeric" min="1" step="1" required defaultValue={qty} className={inputCls} /></label> : hiddenField("qty", qty)}
              </div>
              {!(shows("machineId") && shows("qty") && (start === null || shows("start"))) && <button type="button" onClick={() => setAll(true)} className="block min-h-11 cursor-pointer text-[13px] font-semibold text-accent">Change something else too</button>}
            </>
          )}
          <button className={btnCls}>{drop ? "Mark not done" : "Save change"}</button>
        </>
      )}
    </Form>
  );
}

"use client";

import { useState } from "react";
import { actionButton } from "@/components/action-button";
import { Form } from "@/components/form";
import type { FormAction } from "@/lib/action-result";

/** A button that asks first, in its own place on the page, for what can't be undone. `fields` are posted with it. */
export function RemoveButton({ action, fields, label, title, text, yes }: { action: FormAction; fields: Record<string, string>; label: string; title: string; text: string; yes: string }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={actionButton("risk")}>{label}</button>;
  return (
    <Form action={action} className="flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-3 rounded-[10px] bg-danger-bg px-4 py-3">
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <p role="status" className="min-w-0 flex-[1_1_16rem] text-[15px]"><b className="font-semibold">{title}</b> {text}</p>
      <div className="flex flex-wrap gap-2"><button type="button" autoFocus onClick={() => setOpen(false)} className={actionButton("text")}>Keep it</button><button className={actionButton("risk")}>{yes}</button></div>
    </Form>
  );
}

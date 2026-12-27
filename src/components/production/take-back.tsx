"use client";

import { useState } from "react";
import { Form } from "@/components/form";
import { btnDangerCls, inputCls } from "@/components/flash";

type Action = React.ComponentProps<typeof Form>["action"];

/**
 * Production · take back one booking entered by mistake. A small button opens the reason and a second, red button, so one stray
 * tap never removes an entry. `fields` are the hidden inputs the action needs to come back to the right place.
 */
export function TakeBack({ action, bookingId, number, fields }: { action: Action; bookingId: string; number: string; fields: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="cursor-pointer text-[13px] font-semibold text-danger-ink hover:underline">Take back</button>;
  return (
    <Form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="bookingId" value={bookingId} />
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <label className="min-w-48 flex-1 text-[12px] font-semibold">Why take back {number}?
        <input name="reason" required minLength={3} maxLength={300} autoFocus placeholder="e.g. Entered twice" className={inputCls} />
      </label>
      <button className={btnDangerCls}>Take back</button>
      <button type="button" onClick={() => setOpen(false)} className="min-h-10 cursor-pointer px-2 text-[13px] font-semibold text-ink-2">Keep</button>
    </Form>
  );
}

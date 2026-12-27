"use client";

import { useState } from "react";
import { btnDangerCls, btnSecondaryCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Dialog } from "@/components/ui/overlay";
import type { FormAction } from "@/lib/action-result";

/** "Edit QC" on a report: asks first, then takes the decision back and opens the check again. */
export function EditQc({ action, stage, id, press, what, effect }: {
  action: FormAction; stage: string; id: string; press: boolean;
  what: string; // "QR-261220-0764"
  effect: string; // what taking it back does to the stock
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={btnSecondaryCls} onClick={() => setOpen(true)}>Edit QC</button>
      <Dialog open={open} onOpenChange={setOpen} title={`Edit the QC of ${what}?`}
        description={<>This takes the decision back. {effect} You can then accept or reject it again. The old report stays in the log, marked as edited.</>}
        actions={null}>
        <Form action={action}>
          <input type="hidden" name="stage" value={stage} /><input type="hidden" name="id" value={id} /><input type="hidden" name="press" value={press ? "1" : ""} />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={btnSecondaryCls} onClick={() => setOpen(false)}>Cancel</button>
            <button className={btnDangerCls}>Yes, edit this QC</button>
          </div>
        </Form>
      </Dialog>
    </>
  );
}

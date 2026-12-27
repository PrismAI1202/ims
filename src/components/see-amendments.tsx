"use client";

import { useState } from "react";
import { btnSecondaryCls } from "@/components/flash";
import { Badge } from "@/components/ui";
import { Dialog } from "@/components/ui/overlay";

/** "See amendments" on a PO or a job: a pop-up with every change to it. `unseen`: how many an admin hasn't looked at yet. */
export function SeeAmendments({ title, count, unseen = 0, children }: { title: string; count: number; unseen?: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <>
      <button type="button" className={btnSecondaryCls} onClick={() => setOpen(true)}>See amendments ({count}){unseen > 0 && <Badge tone="warn">{unseen} new</Badge>}</button>
      <Dialog wide open={open} onOpenChange={setOpen} title={title} description="Newest first." actions={<button type="button" className={btnSecondaryCls} onClick={() => setOpen(false)}>Close</button>}>
        <ol className="space-y-4">{children}</ol>
      </Dialog>
    </>
  );
}

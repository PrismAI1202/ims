"use client";

import { useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { btnDangerCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { ActionButton, actionButton } from "@/components/action-button";
import { Dialog } from "@/components/ui/overlay";
import { Select } from "@/components/ui/select";
import type { FormAction } from "@/lib/action-result";

/** A part of a trace that stays folded until asked for. Paper shows everything, so it is always there when printing. */
export function Fold({ show, hide, defaultOpen = false, children }: { show: string; hide: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="flex flex-col gap-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className={actionButton("text", "-ml-3 self-start print:hidden")}>{open ? hide : show}</button>
      <div className={open ? "" : "hidden print:block"}>{children}</div>
    </div>
  );
}

const painted = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/** Prints the page, which every browser can save as a PDF; the file is named after the code. */
export function ExportPdf({ name }: { name: string }) {
  const [busy, setBusy] = useState(false);
  async function print() {
    flushSync(() => setBusy(true));
    await painted(); // "Opening…" is on screen before the print window stops everything
    const was = document.title;
    document.title = name;
    try { window.print(); } finally { document.title = was; setBusy(false); }
  }
  return <ActionButton level="main" busy={busy} busyLabel="Opening…" onClick={print}>Export report</ActionButton>;
}

export function PartPicker({ parts }: { parts: { code: string; href: string; on: boolean }[] }) {
  const router = useRouter();
  return <div className="w-56 max-w-full"><Select name="part" label="Part on this PO" showLabel={false} defaultValue={parts.find((p) => p.on)?.href} options={parts.map((p) => ({ value: p.href, label: p.code }))} onChange={(href) => router.push(href)} /></div>;
}

/** "Put on hold" and "Hold everything not shipped": says what stops, asks why, then does it. */
export function HoldButton({ action, label, title, children, fields, options }: {
  action: FormAction; label: string; title: string; children: React.ReactNode; fields: Record<string, string>;
  options?: { name: string; label: string }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ActionButton level="risk" onClick={() => setOpen(true)}>{label}</ActionButton>
      <Dialog open={open} onOpenChange={setOpen} title={title} description={children} actions={null}>
        <Form action={action} className="flex flex-col gap-3">
          {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          {options?.map((o) => <label key={o.name} className="flex min-h-11 items-center gap-2.5 text-[15px]"><input type="checkbox" name={o.name} value="1" defaultChecked className="size-5" />{o.label}</label>)}
          <label className="text-sm font-medium">Reason<textarea name="reason" required minLength={3} maxLength={300} rows={2} className={inputCls} placeholder="What is suspected, or the complaint or NCR number" /></label>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={btnSecondaryCls} onClick={() => setOpen(false)}>Cancel</button>
            <button className={btnDangerCls}>Put on hold</button>
          </div>
        </Form>
      </Dialog>
    </>
  );
}

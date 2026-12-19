"use client";

import { Check, FileText, Printer } from "lucide-react";
import { cn } from "./cn";
import { Stepper } from "./field";

type L = { printer: string; copies: string; ready: string; offline: string; reason: string; less: string; more: string };

export function PrintSheet({ printers, defaultPrinterId, copies, pdf, reprint, submitLabel, labels }: {
  printers: { id: string; name: string; where: string; online: boolean; offlineSince?: string }[]; defaultPrinterId?: string;
  copies: { name: string; defaultValue: number; hint?: string }; pdf: { label: string; hint: string };
  reprint?: { lastPrinted: string; reasons: { value: string; label: string }[] }; submitLabel?: (n: number) => string; labels: L;
}) {
  const row = "flex min-h-14 cursor-pointer items-center gap-3 rounded-[10px] border border-line bg-surface px-3 peer-checked:border-2 peer-checked:border-primary peer-checked:bg-primary-soft";
  const opts = [...printers.map((p) => ({ id: p.id, title: p.name, Icon: Printer, note: p.online ? `${labels.ready} · ${p.where}` : `${labels.offline} ${p.offlineSince ?? ""}`.trim(), ok: p.online })),
    { id: "pdf", title: pdf.label, Icon: FileText, note: pdf.hint, ok: true }];
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium text-ink-2">{labels.printer}</legend>
        {opts.map((o) => (
          <label key={o.id} className="block">
            <input type="radio" name="printer" value={o.id} defaultChecked={o.id === (defaultPrinterId ?? printers.find((p) => p.online)?.id ?? "pdf")} className="peer sr-only" />
            <span className={row}>
              <o.Icon size={20} aria-hidden className="flex-none text-ink-2" />
              <span className="flex min-w-0 flex-1 flex-col"><b className="truncate">{o.title}</b>
                <span className={cn("flex items-center gap-1.5 text-sm", o.ok ? "text-ink-3" : "text-danger-ink")}>
                  <span aria-hidden className={cn("size-2.5 rounded-full", o.ok ? "bg-ok-ink" : "bg-danger-ink")} />{o.note}
                </span>
              </span>
              <Check size={18} aria-hidden className="invisible flex-none text-primary-ink [.peer:checked+span_&]:visible" />
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink-2">{labels.copies}</span>
        <Stepper name={copies.name} label={labels.copies} defaultValue={copies.defaultValue} min={1} max={99} labels={{ less: labels.less, more: labels.more }} />
        {copies.hint && <span className="text-sm text-ink-3">{copies.hint}</span>}
      </div>
      {reprint && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink-2">{labels.reason}</legend>
          <p className="mb-2 text-sm text-ink-3">{reprint.lastPrinted}</p>
          <div className="flex gap-1 rounded-[10px] bg-surface-sunken p-1">
            {reprint.reasons.map((r) => (
              <label key={r.value} className="flex-1 cursor-pointer">
                <input type="radio" name="reason" value={r.value} required className="peer sr-only" />
                <span className="flex min-h-11 items-center justify-center rounded-md px-2 text-center font-medium text-ink-2 peer-checked:bg-surface peer-checked:font-semibold peer-checked:text-ink peer-checked:shadow-sm">{r.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {submitLabel && <span className="sr-only">{submitLabel(copies.defaultValue)}</span>}
    </div>
  );
}

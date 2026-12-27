"use client";

import { useRef, useState } from "react";
import type { FormAction } from "@/lib/action-result";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { FoundLots } from "@/components/found-lots";
import { Badge, Mono } from "@/components/ui";
import { cn } from "@/components/ui/cn";

// A bin's count sheet. Finishing it takes two taps: "Finish count" lists what will change in stock, and the person who counted
// confirms it. Nobody else approves it.

export interface CountLine { lot: string; code: string; uom: string; system: number; counted: number | null }
interface Change { lot: string; code: string; uom: string; system: number; counted: number }

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const fmt = (v: number) => r3(v).toLocaleString("en-IN");

export function CountSheet({ id, number, bin, back, lines, save, confirm }: {
  id: string; number: string; bin: string; back: string; lines: CountLine[]; save: FormAction; confirm: FormAction;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [changes, setChanges] = useState<Change[] | null>(null); // what confirming will do; null while still counting
  const [missing, setMissing] = useState<string[]>([]);

  const finish = () => {
    const form = box.current?.closest("form");
    if (!form || !form.reportValidity()) return;
    const f = new FormData(form), left: string[] = [], out: Change[] = [];
    for (const l of lines) {
      const v = String(f.get(`qty_${l.lot}`) ?? "").trim();
      if (v === "") left.push(l.lot);
      else if (Math.abs(Number(v) - l.system) > 1e-9) out.push({ ...l, counted: Number(v) });
    }
    const qtys = f.getAll("extraQty").map((v) => String(v).trim());
    f.getAll("extraLot").map((v) => String(v).trim()).forEach((lot, i) => {
      if (!lot) return;
      if (qtys[i] === "") left.push(lot);
      else if (Number(qtys[i]) > 0) out.push({ lot, code: "Found in this bin", uom: "", system: 0, counted: Number(qtys[i]) });
    });
    setMissing(left);
    if (left.length === 0) setChanges(out);
  };

  return (
    <Form action={save} intents={{ confirm }} className="rounded-lg border border-info-ink bg-surface p-3">
      <input type="hidden" name="back" value={back} /><input type="hidden" name="id" value={id} />
      <div ref={box} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold">Count <Mono>{bin}</Mono></p>
          <Badge tone="info">{number}</Badge>
        </div>
        {/* kept on the page while confirming, so its values are what is sent */}
        <div className={cn("space-y-3", changes && "hidden")}>
          <p className="text-xs text-ink-3">Enter what is really in the bin, 0 for a lot that isn&apos;t there. You will see what changes before anything is saved to stock.</p>
          {lines.length === 0 && <p className="text-xs text-ink-3">The system shows nothing in this bin. Add anything you find below.</p>}
          {lines.map((l) => (
            <label key={l.lot} className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-center gap-2 text-xs">
              <span className="flex min-w-0 flex-col">
                <Mono className="truncate text-[13px] text-ink">{l.lot}</Mono>
                <span className="text-ink-3">{l.code}, system {fmt(l.system)} {l.uom}</span>
              </span>
              <input name={`qty_${l.lot}`} type="number" step="any" min="0" inputMode="decimal" defaultValue={l.counted ?? ""} aria-label={`Counted ${l.lot}`}
                aria-invalid={missing.includes(l.lot) || undefined} className={cn(inputCls, "text-right font-mono", missing.includes(l.lot) && "border-danger-ink")} />
            </label>
          ))}
          <FoundLots />
          {missing.length > 0 && <p role="alert" className="text-xs font-semibold text-danger-ink">Enter a count for {missing.join(", ")}, or 0 if it isn&apos;t there.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={finish} className={btnCls}>Finish count</button>
            <button className={btnSecondaryCls}>Save for later</button>
          </div>
        </div>
        {changes && (
          <div className="space-y-3">
            {changes.length === 0 ? <p className="text-sm">Everything matches the system. Nothing in stock will change.</p> : (
              <>
                <p className="text-sm font-semibold">The stock will change to what you counted:</p>
                <ul className="divide-y divide-line">
                  {changes.map((c) => {
                    const d = c.counted - c.system;
                    return (
                      <li key={c.lot} className="flex items-baseline justify-between gap-2 py-1.5 text-xs">
                        <span className="flex min-w-0 flex-col"><Mono className="truncate text-[13px] text-ink">{c.lot}</Mono><span className="text-ink-3">{c.code}, from {fmt(c.system)} to {fmt(c.counted)} {c.uom}</span></span>
                        <Mono className={cn("flex-none font-semibold", d < 0 ? "text-danger-ink" : "text-ok-ink")}>{d > 0 ? "+" : ""}{fmt(d)} {c.uom}</Mono>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <button name="intent" value="confirm" className={btnCls}>{changes.length ? "Yes, change the stock" : "Finish, nothing changes"}</button>
              <button type="button" onClick={() => setChanges(null)} className={btnSecondaryCls}>Go back</button>
            </div>
          </div>
        )}
      </div>
    </Form>
  );
}

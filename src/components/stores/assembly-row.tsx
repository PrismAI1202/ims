"use client";

import { useState } from "react";
import type { FormAction } from "@/lib/action-result";
import type { BinChoice } from "@/lib/bin-order";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { Badge, Mono } from "@/components/ui";

export interface AssemblyLot {
  lotNumber: string; code: string; qty: number; since: string; note: string | null; hold: boolean; passed: boolean;
  /** The lots posted: the lot itself, or every pack Count & label split it into. */
  packs: string[];
}

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/**
 * One lot out at assembly, whole (its packs together). Until QA has checked it the store can only take it back to WIP; once QA passed it,
 * the store shares it out: parts to FG, the rest kept in WIP.
 */
export function AssemblyRow({ lot, back, action, wipBins, fgBins, canMove }: {
  lot: AssemblyLot; back: string; action: FormAction; wipBins: BinChoice[]; fgBins: BinChoice[]; canMove: boolean;
}) {
  const ready = lot.passed && !lot.hold;
  const [fg, setFg] = useState(ready && fgBins.length > 0 ? String(lot.qty) : "0");
  const toFg = Math.min(Math.max(Math.floor(Number(fg) || 0), 0), lot.qty), toWip = lot.qty - toFg;
  const bad = Number(fg) > lot.qty || Number(fg) < 0;
  return (
    <li className="space-y-2 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <Mono className="font-semibold">{lot.lotNumber}</Mono> {lot.code}
          <span className="text-ink-3">sent {lot.since}{lot.note ? `, ${lot.note}` : ""}{lot.packs.length > 1 ? ` · ${lot.packs.length} packs` : ""}</span>
          <Badge tone={lot.hold ? "danger" : lot.passed ? "ok" : "warn"}>{lot.hold ? "On hold" : lot.passed ? "Passed QA" : "Waiting for QA"}</Badge>
        </span>
        <Mono>{n(lot.qty)} pcs</Mono>
      </div>
      {canMove && (
        <Form action={action} className="space-y-2">
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="lotLabel" value={lot.lotNumber} />
          {lot.packs.map((p) => <input key={p} type="hidden" name="lotNumber" value={p} />)}
          {ready ? (
            <>
              <div className="grid items-end gap-2 sm:grid-cols-[6rem_8rem_1fr]">
                <span className="pb-2.5 text-[13px] font-semibold">Move to FG</span>
                <label className="text-[13px]">Parts
                  <input name="fgQty" type="number" min="0" max={lot.qty} step="1" value={fg} onChange={(e) => setFg(e.target.value)} disabled={fgBins.length === 0} className={`${inputCls} font-mono`} />
                </label>
                <label className="text-[13px]">FG bin
                  <select name="fgCode" className={inputCls} disabled={fgBins.length === 0}>{fgBins.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}</select>
                </label>
              </div>
              <div className="grid items-end gap-2 sm:grid-cols-[6rem_8rem_1fr]">
                <span className="pb-2.5 text-[13px] font-semibold">Keep in WIP</span>
                <div className="text-[13px]">Parts<input type="hidden" name="wipQty" value={toWip} /><div className="flex min-h-11 items-center font-mono">{n(toWip)}</div></div>
                <label className="text-[13px]">WIP bin
                  <select name="wipCode" className={inputCls} disabled={toWip === 0}>{wipBins.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}</select>
                </label>
              </div>
              {bad && <p className="text-xs text-danger-ink">Only {n(lot.qty)} parts are at assembly.</p>}
              <button className={btnCls} disabled={bad || (toWip > 0 && wipBins.length === 0)}>
                {toFg === lot.qty ? `Move ${n(toFg)} to FG` : toFg === 0 ? `Put ${n(toWip)} away in WIP` : `Move ${n(toFg)} to FG, keep ${n(toWip)} in WIP`}
              </button>
            </>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-[13px]">WIP bin
                <select name="toCode" required className={inputCls}>{wipBins.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}</select>
              </label>
              <button className={btnSecondaryCls} disabled={wipBins.length === 0}>Back to WIP</button>
              {!lot.hold && <span className="text-xs text-ink-3">QA checks it after assembly (Quality › Final QC); then it can go to FG.</span>}
            </div>
          )}
        </Form>
      )}
    </li>
  );
}

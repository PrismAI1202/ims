"use client";

import { useState } from "react";
import { ActionButton } from "@/components/action-button";
import { inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { nf } from "@/components/qc/pieces";
import { Segmented } from "@/components/setup/controls";
import { fieldLabel, SetupCard, SetupFoot } from "@/components/setup/setup";
import { Badge } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";

export interface GrnRow {
  id: string; code: string; name: string; uom: string; accepted: number; rejected: number; lotNo: string; packs: string | null; deviated: boolean; why: string; /** The store it will wait in. */ store: string;
}
/** What the PO line comes to once this delivery is in: all its lots together. */
export interface PoAfter { code: string; uom: string; left: number; over: number }

/** The GRN: what QA passed goes into staging, what failed goes back, and what happens to the rest of the PO. */
export function GrnForm({ action, gateId, rows, after, receivedBy, vehicle, poNumber }: { action: FormAction; gateId: string; rows: GrnRow[]; after: PoAfter[]; receivedBy: string; vehicle: string; poNumber: string }) {
  const [hold, setHold] = useState<Record<string, boolean>>({}), [over, setOver] = useState("");
  const good = rows.filter((r) => r.accepted > 0), bad = rows.filter((r) => r.rejected > 0), more = after.filter((a) => a.over > 0), left = after.filter((a) => a.left > 0);
  const problem = more.length && over.trim().length < 3 ? "Say why more came than was ordered." : null;
  let n = 0;
  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="gate" value={gateId} />
      {good.length > 0 && (
        <SetupCard n={++n} title="Goes into stock" note="Only what QA accepted. It waits in staging for the store to count, label and put away.">
          <ul className="divide-y divide-line">
            {good.map((r) => (
              <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0"><span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">{r.code}{r.deviated && <Badge tone="warn">On deviation</Badge>}</span><span className="block truncate text-sm text-ink-2">{r.name}</span><span className="block text-sm text-ink-2">Lot {r.lotNo}{r.packs && ` · ${r.packs}`} · {r.store} staging</span></span>
                <span className="text-right text-[19px] font-semibold tabular-nums">{nf(r.accepted)} <span className="text-sm font-normal text-ink-2">{r.uom}</span></span>
              </li>
            ))}
          </ul>
        </SetupCard>
      )}
      {bad.length > 0 && (
        <SetupCard n={++n} title="Goes back to the supplier" note="It never enters stock. Each gets a return note and a debit note.">
          <ul className="divide-y divide-line">
            {bad.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0 flex-[1_1_14rem]"><span className="block text-[15px] font-semibold">{r.code} <span className="text-danger-ink">{nf(r.rejected)} {r.uom}</span></span><span className="block text-sm text-ink-2">Lot {r.lotNo} · {r.why}</span></span>
                <input type="hidden" name="hold" value={hold[r.id] ? r.id : ""} />
                <Segmented label={`${r.code}: where the rejected goods go`} value={hold[r.id] ? "hold" : "send"} onPick={(k) => setHold({ ...hold, [r.id]: k === "hold" })} options={[{ key: "send", label: `On ${vehicle}` }, { key: "hold", label: "Keep in reject area" }]} />
              </li>
            ))}
          </ul>
        </SetupCard>
      )}
      {good.length > 0 && <SetupCard n={++n} title={`What is left of ${poNumber}`}>
        {more.length > 0 && (
          <label className={fieldLabel}><span>Why more came than was ordered <span className="font-normal text-ink-2">({more.map((a) => `${a.code}: ${nf(a.over)} ${a.uom} more`).join(", ")})</span></span>
            <input name="overReason" maxLength={200} value={over} onChange={(e) => setOver(e.target.value)} placeholder="Supplier sends full bags only" autoComplete="off" className={cn(inputCls, "mt-0")} /></label>
        )}
        {left.length > 0 ? (
          <>
            <p className={cn("text-[15px]", more.length > 0 && "mt-4")}>Still to come: {left.map((a, i) => <span key={a.code}>{i > 0 && ", "}<b className="font-semibold">{nf(a.left)} {a.uom}</b> {a.code}</span>)}.</p>
            <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]"><input name="closeShort" value="1" type="checkbox" className="size-5 accent-[var(--color-primary)]" />The supplier won&apos;t send the rest: close the PO</label>
          </>
        ) : <p className={cn("text-[15px]", more.length > 0 && "mt-4")}>Everything ordered has come, so the PO closes.</p>}
      </SetupCard>}
      <SetupFoot problem={problem} told={<span className="text-ink-2">Received by {receivedBy}</span>}>
        <ActionButton type="submit" level="main" disabled={!!problem}>{good.length ? "Generate GRN" : "Return everything"}</ActionButton>
      </SetupFoot>
    </Form>
  );
}

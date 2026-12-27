"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { btnCls, btnSecondaryCls, inputCls } from "@/components/flash";
import { Form } from "@/components/form";
import { TypeTag } from "@/components/mrp-table";
import { num, plural } from "@/components/partners/format";
import { Badge, Card } from "@/components/ui";
import { Combobox } from "@/components/ui/combobox";
import { cn } from "@/components/ui/cn";
import type { FormAction } from "@/lib/action-result";
import { askLimit, beyondNeed, lineKey, type JobLine, type JobRequest } from "@/lib/job-materials";
import { roundToPacks } from "@/lib/stores";
import type { JobRow } from "@/server/services/job-materials";
import { unit } from "./wording";

export interface StoreItem { id: string; code: string; name: string; uom: string; category: string }
const REASONS = ["Spilled or damaged", "Start-up scrap", "More rejects than planned", "Purging or cleaning"];
const box = "size-[22px] flex-none cursor-pointer accent-primary";

/** Assembly and packing material is greyed, each in its own shade, until it is ticked onto the slip. */
const STAGES = [
  { key: "MOULDING", title: "Moulding", hint: "What the machine needs to run.", shade: "" },
  { key: "ASSEMBLY", title: "Assembly", hint: "Needed after First QC. Tick what you want on this slip, or ask for it later.", shade: "bg-surface-sunken" },
  { key: "PACKING", title: "Packaging", hint: "Needed for packing and dispatch. Tick what you want on this slip, or ask for it later.", shade: "bg-line/70" },
] as const;
type StageKey = (typeof STAGES)[number]["key"];

/**
 * One MR slip for a run: a new one, or `editing` one the store hasn't finished. Every material of the BOM is listed by what it is for;
 * the ticked ones go on the slip. Anything beyond the BOM's need, or not in it, asks why and is kept as extra.
 */
export function AskPanel({ job, action, from, editing, items = [], onCancel }: {
  job: JobRow; action: FormAction; /** The screen to come back to. */ from?: string; editing?: JobRequest; items?: StoreItem[]; onCancel?: () => void;
}) {
  const rows = [...job.lines, ...job.later].map((l) => ({ l, key: lineKey(l.line.itemId, l.line.stage ?? "MOULDING"), stage: (l.line.stage ?? "MOULDING") as StageKey }));
  const was = new Map((editing?.lines ?? []).map((l) => [lineKey(l.itemId, l.stage === undefined ? "MOULDING" : l.stage), l]));
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(rows.filter((r) => (editing ? was.has(r.key) : r.stage === "MOULDING" && r.l.ask > 0)).map((r) => r.key)));
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.key, was.has(r.key) ? String(was.get(r.key)!.qty) : r.l.ask > 0 ? String(r.l.ask) : askLimit(r.l) > 0 ? String(askLimit(r.l)) : ""])));
  // Not in the BOM: purge, a consumable. Kept beside the BOM's materials.
  const [other, setOther] = useState<{ item: StoreItem; qty: string; given: number }[]>(() => (editing?.lines ?? []).filter((l) => !rows.some((r) => r.key === lineKey(l.itemId, l.stage)))
    .map((l) => ({ item: { id: l.itemId, code: l.code ?? "", name: l.name ?? l.code ?? "", uom: l.uom ?? "", category: l.category ?? "" }, qty: String(l.qty), given: l.issued })));
  const [reason, setReason] = useState(editing?.reason ?? "");
  const tick = (keys: string[], yes: boolean) => setOn((s) => { const next = new Set(s); for (const k of keys) if (yes) next.add(k); else next.delete(k); return next; });
  const ownOf = (key: string) => { const w = was.get(key); return w ? w.qty - (w.extra ?? 0) : 0; };
  const picked = rows.filter((r) => on.has(r.key)), over = picked.filter((r) => beyondNeed(r.l, Number(qty[r.key]) || 0, ownOf(r.key)) > 1e-9);
  const why = over.length > 0 || other.length > 0, count = picked.length + other.length;

  return (
    <Card>
      <Form action={action} className="space-y-4">
        {from && <input type="hidden" name="from" value={from} />}
        {editing && <input type="hidden" name="id" value={editing.id} />}
        <input type="hidden" name="planSlotId" value={job.id} />
        <input type="hidden" name="seenRequests" value={job.requests.length} />
        <input type="hidden" name="seenQty" value={job.qty} />
        <div>
          <h3 className="font-semibold">{editing ? `Change ${editing.number}` : job.requests.length ? "New slip for this run" : "Material to ask for"}</h3>
          <p className="text-[13px] text-ink-3">Ticked materials go on the slip. Quantities are from the BOM, with sacks rounded up{!editing && job.running && job.requests.length === 0 ? ". If some is already at the machine, lower them" : ""}.</p>
        </div>
        {(job.ended ? [...STAGES.slice(1), STAGES[0]] : STAGES).map((s) => {
          const mine = rows.filter((r) => r.stage === s.key), ticked = mine.filter((r) => on.has(r.key)).length;
          if (mine.length === 0) return null;
          return (
            <section key={s.key} aria-label={s.title} className="overflow-hidden rounded-[10px] border border-line">
              <label className={cn("flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2.5", s.shade || "bg-surface")}>
                <input type="checkbox" className={box} aria-label={`All of ${s.title}`} checked={ticked === mine.length} ref={(el) => { if (el) el.indeterminate = ticked > 0 && ticked < mine.length; }} onChange={(e) => tick(mine.map((r) => r.key), e.target.checked)} />
                <span><span className="block text-sm font-semibold">{s.title}</span><span className="block text-[13px] text-ink-2">{job.ended && s.key === "MOULDING" ? "This run is over. Anything more for the machine counts as extra." : s.hint}</span></span>
              </label>
              <ul className="divide-y divide-line">
                {mine.map((r) => <Row key={r.key} l={r.l} job={job} on={on.has(r.key)} shade={s.shade || "bg-surface-sunken"} given={was.get(r.key)?.issued ?? 0} value={qty[r.key]}
                  onTick={(yes) => tick([r.key], yes)} onQty={(v) => setQty({ ...qty, [r.key]: v })} />)}
              </ul>
            </section>
          );
        })}
        {(other.length > 0 || items.length > 0) && (
          <div className="space-y-2">
            {other.map((o, i) => (
              <div key={o.item.id} className="grid grid-cols-[auto_minmax(0,1fr)_8rem_auto] items-center gap-3 text-sm">
                <TypeTag category={o.item.category} />
                <span className="min-w-0"><span className="block font-semibold">{o.item.name}</span><span className="block text-[13px] text-ink-3">Not in the BOM</span></span>
                <Qty itemId={o.item.id} stage="NONE" name={o.item.name} uom={o.item.uom} value={o.qty} onChange={(v) => setOther(other.map((x, k) => (k === i ? { ...x, qty: v } : x)))} />
                {o.given === 0 ? <button type="button" aria-label={`Take ${o.item.name} off`} onClick={() => setOther(other.filter((_, k) => k !== i))} className="flex size-11 cursor-pointer items-center justify-center text-ink-3 hover:text-ink"><X size={18} aria-hidden /></button> : <span className="size-11" />}
              </div>
            ))}
            {items.length > 0 && <Combobox key={other.length} name="otherItem" label="Something not in the BOM" placeholder="For example purging compound" searchPlaceholder="Search by code or name" emptyText="No material matches."
              onChange={(id) => { const item = items.find((x) => x.id === id); if (item) setOther([...other, { item, qty: "", given: 0 }]); }}
              options={items.filter((i) => !rows.some((r) => r.l.line.itemId === i.id) && !other.some((o) => o.item.id === i.id)).map((i) => ({ value: i.id, label: i.name, hint: i.code }))} />}
          </div>
        )}
        {why ? (
          <div className="space-y-2 rounded-xl border border-warn-ink bg-warn-bg p-3 text-[13px]">
            <p className="font-semibold">Why do you need more than the run does?
              {over.length > 0 && <span className="block font-normal text-ink-2">{over.map((r) => `${r.l.line.name}: ${num(askLimit(r.l, ownOf(r.key)))} ${unit(r.l.line.uom, 2)} still needed`).join(". ")}. The rest counts as extra.</span>}
            </p>
            <div className="flex flex-wrap gap-2">{REASONS.map((r) => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={cn("min-h-10 cursor-pointer rounded-full border-[1.5px] px-3 font-semibold", reason === r ? "border-primary bg-primary-soft" : "border-border-strong bg-surface")}>{r}</button>)}</div>
            <input name="reason" aria-label="Why you need it" required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Pick one, or say what happened" className={`${inputCls} bg-surface`} />
          </div>
        ) : editing?.reason ? <input type="hidden" name="reason" value={editing.reason} /> : null}
        <div className="flex flex-wrap gap-2">
          <button disabled={count === 0} className={`${btnCls} w-full disabled:opacity-50 sm:w-auto`}>{count === 0 ? "Tick a material first" : editing ? "Save changes" : `Ask the store for ${plural(count, "material")}`}</button>
          {onCancel && <button type="button" onClick={onCancel} className={btnSecondaryCls}>Back</button>}
        </div>
      </Form>
    </Card>
  );
}

function Row({ l, job, on, shade, given, value, onTick, onQty }: { l: JobLine; job: JobRow; on: boolean; shade: string; given: number; value: string; onTick: (yes: boolean) => void; onQty: (v: string) => void }) {
  const { line } = l, moulding = (line.stage ?? "MOULDING") === "MOULDING", stock = job.stock[line.itemId] ?? 0, before = moulding ? Math.min(stock, job.before[line.itemId] ?? 0) : 0;
  const typed = Number(value) || 0, { packs, extra } = roundToPacks(typed, line.packSize), u = (n: number) => `${num(n)} ${unit(line.uom, n)}`;
  const short = moulding ? job.short.find((s) => s.code === line.code)?.qty ?? 0 : on ? Math.max(0, Math.round((typed - stock) * 100) / 100) : 0;
  return (
    <li className={cn("grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-3 py-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)_8.5rem]", on ? "bg-surface" : shade)}>
      <input type="checkbox" className={`${box} mt-0.5`} checked={on} disabled={given > 0} onChange={(e) => onTick(e.target.checked)} aria-label={`${line.name} on this slip`} />
      <div className={cn("min-w-0 space-y-1", !on && "text-ink-2")}>
        <p className="flex flex-wrap items-center gap-2 font-semibold"><TypeTag category={line.category} />{line.name}</p>
        <p className="text-[13px] text-ink-2">Needs {u(l.need)}{l.asked > 0 && `, asked for ${num(l.asked)}, given ${num(l.given)}`}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-3">
          {short > 0 && <Badge tone="danger">Short by {u(short)}</Badge>}
          <span>{u(stock)} in stores{before > 0 && `, ${num(before)} of it for jobs before this one`}</span>
        </p>
      </div>
      <div className="col-start-2 sm:col-start-3">
        <Qty itemId={line.itemId} stage={line.stage ?? "MOULDING"} name={line.name} uom={line.uom} value={value} onChange={onQty} off={!on} min={given} />
        {given > 0 && <span className="mt-1 block text-xs text-ink-3">{num(given)} given already</span>}
        {on && packs !== null && typed > 0 && <span className="mt-1 block text-xs text-ink-3">{extra === 0 ? plural(packs, "sack") : `The store will bring ${plural(packs, "sack")}`} of {num(line.packSize!)}</span>}
      </div>
    </li>
  );
}

/** A quantity box with its unit. Off, it shows the amount greyed and posts nothing. */
function Qty({ itemId, stage, name, uom, value, onChange, off, min = 0 }: { itemId: string; stage: string; name: string; uom: string; value: string; onChange: (v: string) => void; off?: boolean; min?: number }) {
  return (
    <span className="relative block">
      {!off && <><input type="hidden" name="itemId" value={itemId} /><input type="hidden" name="stage" value={stage} /></>}
      <input name={off ? undefined : "qty"} disabled={off} required={!off} type="number" min={min || 0.001} step="any" inputMode="decimal" placeholder="0" aria-label={`Quantity of ${name} to ask for`} value={value} onChange={(e) => onChange(e.target.value)}
        className={cn(inputCls, "mt-0 pr-12", off && "cursor-not-allowed bg-transparent! text-ink-3")} />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-ink-3">{unit(uom, 2)}</span>
    </span>
  );
}

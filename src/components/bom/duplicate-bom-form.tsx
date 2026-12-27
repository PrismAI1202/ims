"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Form } from "@/components/form";
import { btnCls, inputCls } from "@/components/flash";
import { MultiSelect } from "@/components/ui/multi-select";
import type { FormAction } from "@/lib/action-result";

/**
 * Duplicate a BOM for variants of a part (colours, a customer's marking): pick finished parts that have no BOM yet, and/or name new
 * ones. Each gets a draft copy of this BOM, to change what differs and save. Posts `toItemId` per pick and `newCode`/`newName` per row.
 */
export function DuplicateBomForm({ action, fromFgItemId, fromCode, parts }: {
  action: FormAction; fromFgItemId: string; fromCode: string; parts: { id: string; code: string; name: string }[];
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [rows, setRows] = useState<{ key: number; code: string; name: string }[]>([]);
  const [next, setNext] = useState(1);
  const filled = rows.filter((r) => r.code.trim() || r.name.trim()).length;
  const total = picked.length + filled;
  const set = (key: number, k: "code" | "name", v: string) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [k]: v } : r)));

  return (
    <Form action={action} className="space-y-4">
      <input type="hidden" name="fromFgItemId" value={fromFgItemId} />
      {picked.map((id) => <input key={id} type="hidden" name="toItemId" value={id} />)}

      <section className="space-y-2 rounded-[14px] bg-white p-4">
        <h3 className="font-display text-sm font-bold">Parts already in the item master</h3>
        <p className="text-xs text-ink-3">Finished parts with no BOM or draft yet.</p>
        {parts.length ? (
          <MultiSelect label="Copy to" hideLabel options={parts.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} value={picked} onChange={setPicked} all="Pick parts" noun="parts" searchable />
        ) : <p className="text-sm text-ink-3">Every finished part has a BOM or a draft already. Add new parts below.</p>}
      </section>

      <section className="space-y-2 rounded-[14px] bg-white p-4">
        <h3 className="font-display text-sm font-bold">New parts</h3>
        <p className="text-xs text-ink-3">For a variant that isn&apos;t in the item master yet, e.g. the black version of {fromCode}. It is added as a finished part.</p>
        {rows.map((r, i) => (
          <div key={r.key} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto]">
            <label className="text-[13px]">Part code<input name="newCode" value={r.code} onChange={(e) => set(r.key, "code", e.target.value)} required maxLength={40} placeholder={`e.g. ${fromCode}-BLK`} aria-label={`New part ${i + 1} code`} className={inputCls} /></label>
            <label className="text-[13px]">Name<input name="newName" value={r.name} onChange={(e) => set(r.key, "name", e.target.value)} required maxLength={120} placeholder="e.g. Cover, black" aria-label={`New part ${i + 1} name`} className={inputCls} /></label>
            <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={`Remove new part ${i + 1}`} className="flex size-11 cursor-pointer items-center justify-center rounded-lg text-ink-3 hover:bg-danger-bg hover:text-danger"><Minus size={18} aria-hidden /></button>
          </div>
        ))}
        <button type="button" onClick={() => { setRows((rs) => [...rs, { key: next, code: "", name: "" }]); setNext(next + 1); }} className="flex min-h-10 cursor-pointer items-center gap-1 text-[13px] font-semibold text-accent">
          <Plus size={16} aria-hidden /> Add a new part
        </button>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button disabled={total === 0} className={`${btnCls} disabled:opacity-40`}>{total === 0 ? "Make drafts" : `Make ${total} draft${total === 1 ? "" : "s"}`}</button>
        <p className="text-xs text-ink-3">Each draft is this BOM: mould, weight, materials, suppliers, alternates and customers. Open it from Drafts on the BOMs list, change what differs, and save.</p>
      </div>
    </Form>
  );
}

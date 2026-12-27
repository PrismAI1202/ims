"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Form } from "@/components/form";
import type { FormAction } from "@/lib/action-result";
import { perHourOf, RUN_GRID, secPerPartOf, showPerHour, showSec } from "@/lib/run-time";
import type { RunTimeMould, RunTimeRow } from "@/server/services/run-times";

// The run times table: one block per mould, its own time ("Any machine") and a row for each machine it has a time on. Each row is its
// own form. People give the speed as parts per hour (what they know from the shop floor); the exact seconds per part behind it
// figure is posted (exactSec) so a round number of parts per hour stays round.

const box = "min-h-10 w-full rounded-lg border border-border bg-white px-2 text-right font-mono text-sm aria-[invalid=true]:border-danger aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-danger/30";
const cap = "text-[11px] font-semibold text-ink-3 md:sr-only";
type Machine = { id: string; code: string; tonnage: number | null };

export function RunTimesTable({ moulds, machines, canEdit, back, save, remove, plantSetup }: {
  /** The plant's default setup (mould change) minutes, for any row without its own. */ plantSetup: number;
  moulds: RunTimeMould[]; machines: Machine[]; canEdit: boolean; back: string; save: FormAction; remove: FormAction;
}) {
  return (
    <ul className="divide-y divide-line">
      {/* Saved figures are in the keys, so a row starts again from what was stored once its save went through. */}
      {moulds.map((m) => <MouldBlock key={`${m.id}:${m.machines.length}`} m={m} machines={machines} canEdit={canEdit} back={back} save={save} remove={remove} plantSetup={plantSetup} />)}
    </ul>
  );
}

function MouldBlock({ m, machines, canEdit, back, save, remove, plantSetup }: { m: RunTimeMould; machines: Machine[]; canEdit: boolean; back: string; save: FormAction; remove: FormAction; plantSetup: number }) {
  // An empty setup falls back: Any machine to the plant's default, a machine to the mould's own setup (else the plant's).
  const ownFall = { min: plantSetup, from: "Plant default" }, machineFall = m.own.setupMin === null ? ownFall : { min: m.own.setupMin, from: "Mould's setup" };
  const [adding, setAdding] = useState(false);
  const listed = new Set(m.machines.map((r) => r.machineId));
  const free = machines.filter((x) => !listed.has(x.id) && (!m.minTonnage || (x.tonnage ?? 0) >= m.minTonnage));
  const none = m.own.cycleSec === null && m.machines.length === 0;
  return (
    <li className={none ? "bg-warn-bg/40" : ""}>
      <Row key={keyOf(m.own)} r={m.own} fall={ownFall} canEdit={canEdit} back={back} save={save} remove={remove} none={none} />
      {m.machines.map((r) => <Row key={keyOf(r)} r={r} fall={machineFall} canEdit={canEdit} back={back} save={save} remove={remove} />)}
      {adding && <Row r={{ ...m.own, id: null, cycleSec: null, setupMin: null }} pick={free} fall={machineFall} canEdit back={back} save={save} remove={remove} onCancel={() => setAdding(false)} />}
      {canEdit && !adding && free.length > 0 && (
        <div className={`${RUN_GRID} px-3 pb-2`}>
          <span className="hidden md:block" />
          <button type="button" onClick={() => setAdding(true)} className="flex min-h-9 w-fit cursor-pointer items-center gap-1 text-[13px] font-semibold text-accent">
            <Plus size={15} aria-hidden /> Time on a machine
          </button>
        </div>
      )}
    </li>
  );
}

const keyOf = (r: RunTimeRow) => `${r.id ?? "own"}:${r.cycleSec}:${r.setupMin}:${r.cavities}`;

function Row({ r, pick, fall, canEdit, back, save, remove, none = false, onCancel }: {
  r: RunTimeRow; fall: { min: number; from: string }; pick?: Machine[]; canEdit: boolean; back: string; save: FormAction; remove: FormAction; none?: boolean; onCancel?: () => void;
}) {
  const own = r.machineId === null && !pick;
  const startSec = r.cycleSec === null ? null : r.cycleSec / Math.max(1, r.cavities);
  const [sec, setSec] = useState<number | null>(startSec);
  const [hourText, setHourText] = useState(showPerHour(startSec === null ? null : perHourOf(startSec)));
  const [setup, setSetup] = useState(r.setupMin === null ? "" : String(r.setupMin));
  const dirty = !!pick || sec !== startSec || setup !== (r.setupMin === null ? "" : String(r.setupMin));

  const typedHour = (v: string) => { setHourText(v); const n = Number(v); setSec(n > 0 ? secPerPartOf(n) : null); };

  const who = (
    <span className="flex min-w-0 flex-col">
      {own || pick ? <><span className="font-mono text-sm font-semibold">{r.mould}</span><span className="truncate text-xs text-ink-3">{r.parts.join(", ") || r.mouldName}</span></> : <span className="hidden md:block" />}
    </span>
  );
  const where = pick ? (
    <label className="text-xs"><span className={cap}>Machine</span>
      <select name="machineId" required defaultValue="" className="min-h-10 w-full rounded-lg border border-border bg-white px-2 text-sm">
        <option value="" disabled>Choose a machine</option>
        {pick.map((x) => <option key={x.id} value={x.id}>{x.code}{x.tonnage ? ` · ${x.tonnage} T` : ""}</option>)}
      </select>
    </label>
  ) : own ? (
    <span className="flex flex-col text-sm"><span className="font-semibold">Any machine</span><span className="text-[11px] text-ink-3">{none ? "No time yet: the plan can't place it" : "Where it has no time of its own"}</span></span>
  ) : (
    <span className="flex flex-col text-sm">
      <span className="font-mono font-semibold">{r.machine}{r.tonnage ? <span className="font-sans text-xs font-normal text-ink-3"> · {r.tonnage} T</span> : null}</span>
      {r.home && <span className="text-[11px] text-ink-3">Usual machine</span>}
    </span>
  );
  const cycle = sec ? `${showSec(sec * r.cavities)} s` : "—";
  const rowCls = `${RUN_GRID} px-3 py-2.5`;

  if (!canEdit) {
    return (
      <div className={rowCls}>
        {who}{where}
        <Cell label="Cavities">{r.cavities}</Cell>
        <Cell label="Parts per hour">{hourText || "—"}</Cell>
        <Cell label="Cycle per shot">{cycle}</Cell>
        <Cell label="Setup (min)">{setup || <>{fall.min}<span className="block font-sans text-[10px] text-ink-3">{fall.from}</span></>}</Cell>
        <span />
      </div>
    );
  }
  return (
    <Form action={save} intents={{ remove }} className={rowCls}>
      <input type="hidden" name="mouldId" value={r.mouldId} />
      {!pick && <input type="hidden" name="machineId" value={r.machineId ?? ""} />}
      {r.id && <input type="hidden" name="id" value={r.id} />}
      <input type="hidden" name="exactSec" value={sec ?? ""} />
      <input type="hidden" name="back" value={back} />
      {who}{where}
      {/* Cavities belong to the mould and are changed in its details (Moulds tab), never here. */}
      <Cell label="Cavities">{r.cavities}</Cell>
      <label><span className={cap}>Parts per hour</span>
        <input name="perHour" type="number" min="0" step="any" inputMode="decimal" value={hourText} onChange={(e) => typedHour(e.target.value)} placeholder="/h" aria-label={`Parts per hour, ${r.mould} ${own ? "any machine" : r.machine ?? "new machine"}`} className={box} />
      </label>
      <Cell label="Cycle per shot">{cycle}</Cell>
      <label className="relative"><span className={cap}>Setup (min)</span>
        <input name="setupMin" type="number" min="0" max="1440" step="1" value={setup} onChange={(e) => setSetup(e.target.value)} placeholder={String(fall.min)} title={setup ? undefined : `${fall.from}: ${fall.min} min. Type a number to give this row its own.`} aria-label={`Setup minutes, ${r.mould} ${own ? "any machine" : r.machine ?? "new machine"}`} className={`${box} placeholder:text-ink-2`} />
        {!setup && <span className="pointer-events-none absolute -bottom-3.5 right-1 text-[10px] text-ink-3">{fall.from}</span>}
      </label>
      {/* Save, then a fixed slot for ✕ (empty on rows without one), so Save lines up on every row. */}
      <span className="grid grid-cols-[1fr_2.5rem] items-center gap-1">
        <button disabled={!dirty} className="min-h-10 w-full cursor-pointer rounded-lg bg-accent px-3 text-[13px] font-semibold text-white hover:bg-accent-hover disabled:cursor-default disabled:bg-line disabled:text-ink-3">Save</button>
        {r.id && <button name="intent" value="remove" formNoValidate aria-label={`Take ${r.machine}'s time off ${r.mould}`} title="Take this machine's time off: the plan uses the mould's own time there" className="flex size-10 cursor-pointer items-center justify-center rounded-lg text-ink-3 hover:bg-danger-bg hover:text-danger"><X size={16} aria-hidden /></button>}
        {onCancel && <button type="button" onClick={onCancel} aria-label="Cancel" className="flex size-10 cursor-pointer items-center justify-center rounded-lg text-ink-3 hover:bg-canvas"><X size={16} aria-hidden /></button>}
        {!r.id && !onCancel && <span aria-hidden />}
      </span>
    </Form>
  );
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return <span className="flex flex-col md:block md:text-right"><span className={cap}>{label}</span><span className="font-mono text-sm">{children}</span></span>;
}

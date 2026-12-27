"use client";

import { Explain } from "@/components/info-tip";
import { useRouter } from "next/navigation";
import { useDeferredValue, useMemo, useState, useTransition } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import { Flash, inputCls } from "@/components/flash";
import { Badge, Card, headerBtnCls, PageHeader } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { rowsFromText } from "@/lib/customer-po";
import type { PlanContext } from "@/lib/machine-plan";
import type { PlanMaterials } from "@/lib/plan-materials";
import { BLANK_ROW, checkPlan, PLAN_COLUMNS, readPlanRows, type PlanSheetRow } from "@/lib/plan-sheet";
import { fmtDuration, fmtMoment, MIN } from "@/lib/plant-time";
import { href } from "@/lib/url";
import type { PlanPoWeek } from "@/server/services/planning";
import { importAction } from "@/app/(app)/planning/actions";

const PAGE = 100;
const WIDTH: Record<keyof PlanSheetRow, string> = { machine: "w-24", part: "w-32", qty: "w-24", start: "w-40", po: "w-36", hours: "w-20", note: "w-36" };

/** A plan from Excel: choose the file (or paste the cells), look at what it does, fix rows on the spot, then save. */
export function ImportPlan({ ctx, poWeeks, materials }: { materials: PlanMaterials; ctx: PlanContext; poWeeks: Record<string, PlanPoWeek[]> }) {
  const router = useRouter();
  const [rows, setRows] = useState<PlanSheetRow[]>([]), [name, setName] = useState("");
  const [replace, setReplace] = useState(true), [onlyBad, setOnlyBad] = useState(false), [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState<string | null>(null), [reading, setReading] = useState(false), [paste, setPaste] = useState("");
  const [busy, start] = useTransition();
  const given = useDeferredValue(rows);
  const check = useMemo(() => checkPlan(given, ctx, poWeeks, replace, materials), [given, ctx, poWeeks, replace, materials]);
  const runs = new Map(check.ctx.runs.map((r) => [r.id, r]));

  const load = (cells: string[][], from: string) => {
    const r = readPlanRows(cells);
    if (r.error) { setError(r.error); return; }
    setRows(r.rows); setName(from); setError(null); setLimit(PAGE); setOnlyBad(false);
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setReading(true); setError(null);
    try {
      const body = new FormData(); body.set("file", file);
      const res = await fetch("/api/v1/plan-file", { method: "POST", body });
      const json = await res.json();
      if (res.ok) load(json.rows, file.name); else setError(json.error ?? "Could not read the file.");
    } catch { setError("Could not send the file. Check the connection and try again."); }
    setReading(false);
  };
  const edit = (i: number, k: keyof PlanSheetRow, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const save = () => start(async () => {
    setError(null);
    try {
      const r = await importAction(rows, replace);
      if ("error" in r) setError(r.error); else router.push(href("/planning", { ok: r.ok }));
    } catch { setError("Could not save. Check the connection and try again."); }
  });

  const added = [...runs.values()].filter((r) => r.id.startsWith("new:"));
  const warnings = check.rows.filter((r) => r.status === "warn").length;
  const list = rows.map((r, i) => ({ r, i, c: check.rows[i] })).filter((x) => !onlyBad || (x.c && x.c.status !== "ok"));
  const first = Math.min(...added.map((r) => r.start)), last = Math.max(...added.map((r) => r.end));

  return (
    <div className="space-y-4">
      <PageHeader title="Upload a machine plan" subtitle="For a few days, a month or longer. Nothing is saved until you have checked it."
        right={<><a href="/api/v1/plan-file" className={headerBtnCls}>Download the template</a></>} />
      <div aria-live="polite" className="empty:hidden"><Flash error={error ?? undefined} /></div>

      {rows.length === 0 ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="space-y-3">
            <h2 className="text-[17px] font-semibold">Choose the Excel file</h2>
            <p className="text-sm text-ink-2">Each row is a job: <b className="font-semibold">Machine, Part and Quantity</b>. Start, Customer PO and Note are optional. The mould changes and finish times are worked out for you. The template already holds the jobs waiting on the plan.</p>
            <label className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border-2 border-dashed border-border-strong p-8 text-center text-sm focus-within:outline-2 focus-within:outline-focus", reading && "opacity-60")}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}>
              <Upload size={22} aria-hidden /><span className="font-semibold">{reading ? "Reading the file…" : "Choose a file or drop it here"}</span><span className="text-ink-3">.xlsx or .csv, up to 5 MB</span>
              <input type="file" accept=".xlsx,.csv" className="sr-only" disabled={reading} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </Card>
          <Card className="space-y-3">
            <h2 className="text-[17px] font-semibold">Or paste from Excel</h2>
            <label className="block text-[13px] font-semibold">Copy the rows with their headings
              <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={7} placeholder={"Machine\tPart\tQuantity"} className={cn(inputCls, "font-mono text-sm")} />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!paste.trim()} onClick={() => load(rowsFromText(paste), "pasted rows")}>Read the rows</Button>
              <Button variant="ghost" onClick={() => { setRows([{ ...BLANK_ROW }]); setName("typed rows"); setError(null); }}>Type them instead</Button>
            </div>
          </Card>
        </div>
      ) : (
        <>
          <Card className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[17px] font-semibold">{rows.length} row{rows.length === 1 ? "" : "s"} from {name}</h2>
                <p className="text-sm text-ink-2">
                  {check.errors ? <b className="font-semibold text-danger-ink">{check.errors} to fix before saving</b> : "Ready to save"}{warnings > 0 && `, ${warnings} with a warning`}
                  {added.length > 0 && `. ${fmtMoment(first)} to ${fmtMoment(last)}, ${fmtDuration(added.reduce((a, r) => a + r.setupMin, 0))} of mould changes`}.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" onClick={() => { setRows([]); setError(null); }}>Choose another file</Button>
                <Button onClick={save} loading={busy} loadingLabel="Saving" disabled={check.errors > 0 || given !== rows}>Save to the plan</Button>
              </div>
            </div>
            <fieldset className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <legend className="sr-only">What happens to jobs already on these machines</legend>
              <label className="flex items-start gap-2"><input type="radio" name="mode" checked={replace} onChange={() => setReplace(true)} className="mt-1" />
                <span><b className="font-semibold">Replace</b> the waiting jobs on these machines for this time{replace && <> <span className="text-ink-3">({check.removed.length} will be taken off)</span></>}</span></label>
              <label className="flex items-start gap-2"><input type="radio" name="mode" checked={!replace} onChange={() => setReplace(false)} className="mt-1" />
                <span><b className="font-semibold">Add</b> after the jobs already on these machines</span></label>
            </fieldset>
            <p className="text-[13px] text-ink-3">Jobs that have started, other machines, and maintenance that isn’t in the file stay as they are.</p>
            {(check.errors > 0 || warnings > 0) && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyBad} onChange={(e) => setOnlyBad(e.target.checked)} />Show only rows with a problem or warning</label>}
          </Card>

          <div className="overflow-x-auto rounded-[10px] border border-line bg-surface" tabIndex={0} role="region" aria-label="Rows to check">
            <table className="w-full min-w-[78rem] text-left text-sm">
              <thead className="text-[13px] text-ink-3"><tr className="border-b border-line"><th className="px-3 py-2 font-semibold">Row <Explain word="Row" /></th><th className="px-3 py-2 font-semibold">Check <Explain word="Check" /></th><th className="px-3 py-2 font-semibold">Runs <Explain word="Runs" /></th>{PLAN_COLUMNS.map((c) => <th key={c.key} className="px-1.5 py-2 font-semibold">{c.key === "hours" ? "Hours" : c.title}</th>)}<th><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>
                {list.slice(0, limit).map(({ r, i, c }) => {
                  const run = c?.runId ? runs.get(c.runId) : undefined;
                  return (
                    <tr key={i} className="border-b border-line align-top last:border-0">
                      <td className="px-3 py-3 tabular-nums text-ink-3">{i + 1}</td>
                      <td className="w-64 min-w-64 px-3 py-2 text-[13px]">{!c ? "" : c.status === "ok" ? <Badge tone="ok">OK</Badge> : <><Badge tone={c.status === "error" ? "danger" : "warn"}>{c.status === "error" ? "Fix" : "Check"}</Badge> {c.messages.join(" ")}</>}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-[13px] text-ink-2">{run ? <>{fmtMoment(run.start)}<br />to {fmtMoment(run.end)} ({fmtDuration((run.end - run.start) / MIN)})</> : "—"}</td>
                      {PLAN_COLUMNS.map((k) => <td key={k.key} className="px-1 py-1.5"><input value={r[k.key]} aria-label={`Row ${i + 1} ${k.title}`} onChange={(e) => edit(i, k.key, e.target.value)} className={cn("h-9 rounded-md border border-border bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-focus", WIDTH[k.key], k.key === "qty" && "text-right tabular-nums")} /></td>)}
                      <td className="px-2 py-2"><button type="button" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="flex size-9 cursor-pointer items-center justify-center rounded-md text-ink-3 hover:bg-surface-sunken"><Trash2 size={16} aria-hidden /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-2">
            {list.length > limit && <Button variant="secondary" size="sm" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, list.length - limit)} more of {list.length}</Button>}
            <Button variant="ghost" size="sm" onClick={() => { setRows([...rows, { ...BLANK_ROW }]); setOnlyBad(false); setLimit(Math.max(limit, rows.length + 1)); }}><Plus size={16} aria-hidden />Add a row</Button>
          </div>
        </>
      )}
    </div>
  );
}

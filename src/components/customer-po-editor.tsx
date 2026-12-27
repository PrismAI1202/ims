"use client";

import { Explain, ExplainField } from "@/components/info-tip";
import { useMemo, useState } from "react";
import { CheckCircle2, ClipboardPaste, Clock, FileSpreadsheet, Keyboard, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Form } from "@/components/form";
import { PartInput, type PartOption } from "@/components/part-input";
import { Combobox } from "@/components/ui/combobox";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Card } from "@/components/ui";
import { inputCls } from "@/components/flash";
import { DownloadLink } from "@/components/download-link";
import type { FormAction } from "@/lib/action-result";
import {
  checkGrid, dueDatesOf, MAX_WEEKS, normCode, parseQty, parseSchedule, rowsFromText, spreadEvenly, trimWeeks, weeksAfterClose, weeksToClose, weekSum, type PoGrid,
} from "@/lib/customer-po";

// New Customer PO: PO details, then the grid filled by pasting the email table, uploading the template, or typing; each row is
// checked live (lib/customer-po.ts, the same rules the server applies on confirm). Save as draft keeps it as typed. A part without a BOM
// (a new product, or one of ours) keeps the PO a draft: "Ask the admin for the BOM" saves the draft and sends the request in one go.

interface EditRow { code: string; description: string; weeks: string[]; total: string; tentative: string }
export interface EditorInitial { id?: string; customerId: string; poNumber: string; poDate: string; closeDate: string; notes: string; grid: PoGrid }

const blank = (): EditRow => ({ code: "", description: "", weeks: Array(MAX_WEEKS).fill(""), total: "", tentative: "" });
const cell = (n: number | null) => (n === null || Number.isNaN(n) ? "" : String(n));
const fromGrid = (g: PoGrid): EditRow[] => g.rows.map((r) => ({ code: r.code, description: r.description, weeks: r.weeks.map(cell), total: cell(r.total), tentative: cell(r.tentative) }));
const toGrid = (rows: EditRow[], weeks: number, dueDates?: (string | null)[]): PoGrid => ({
  weeks, dueDates: dueDates?.slice(0, weeks),
  rows: rows.filter((r) => r.code.trim() || r.description.trim() || [...r.weeks, r.total, r.tentative].some((x) => x.trim()))
    .map((r) => ({ code: r.code.trim(), description: r.description.trim(), weeks: r.weeks.map((w, i) => (i < weeks ? parseQty(w) : null)), total: parseQty(r.total), tentative: parseQty(r.tentative) })),
});
const typedSum = (r: EditRow, weeks: number) => r.weeks.slice(0, weeks).reduce((a, x) => a + (parseQty(x) || 0), 0);
const fmt = (n: number) => n.toLocaleString("en-IN");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

type Source = "paste" | "upload" | "type";

export function CustomerPoEditor({ customers, parts, requests, initial, confirm, saveDraft, ask }: {
  customers: { id: string; name: string; code: string }[];
  parts: PartOption[];
  requests: Record<string, { status: "PENDING" | "REJECTED"; reason: string | null }>; // BOMs already asked for, by part code
  initial: EditorInitial;
  confirm: FormAction;
  saveDraft: FormAction;
  ask: FormAction;
}) {
  const [poDate, setPoDate] = useState(initial.poDate);
  const [closeDate, setCloseDate] = useState(initial.closeDate);
  const [weeks, setWeeks] = useState(initial.grid.weeks);
  // Until someone sets the number of weeks (the buttons, or a pasted or uploaded table, or a saved draft), it follows the PO's dates.
  const [weeksByHand, setWeeksByHand] = useState(!!initial.id || initial.grid.rows.length > 0);
  const [dueDates, setDueDates] = useState<(string | null)[]>(initial.grid.dueDates ?? []);
  const [rows, setRows] = useState<EditRow[]>(initial.grid.rows.length ? fromGrid(initial.grid) : [blank()]);
  const [source, setSource] = useState<Source>("type");
  const [paste, setPaste] = useState("");
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const fitWeeks = (from: string, to: string) => {
    const fit = weeksToClose(from, to);
    if (weeksByHand || fit === null) return;
    // never hide a week that already has a quantity
    const used = Math.max(0, ...rows.map((r) => r.weeks.findLastIndex((x) => x.trim() !== "") + 1));
    setWeeks(Math.max(fit, used));
  };
  const changeWeeks = (by: number) => { setWeeksByHand(true); setWeeks((w) => Math.min(MAX_WEEKS, Math.max(1, w + by))); };

  const nameOf = useMemo(() => new Map(parts.map((p) => [p.code.toUpperCase(), p.name])), [parts]);
  const grid = toGrid(rows, weeks, dueDates);
  const closes = /^\d{4}-\d{2}-\d{2}$/.test(closeDate);
  const due = closes ? dueDatesOf(grid, closeDate) : [];
  const late = closes ? weeksAfterClose(grid, closeDate) : [];
  // Counted back from the close date, the first weeks can fall before the PO itself: allowed, but say so.
  const early = due.flatMap((d, i) => (poDate && d < poDate ? [i + 1] : []));
  const setDue = (i: number, v: string) => setDueDates((d) => { const x = [...d]; x[i] = v || null; return x; });
  const noBom = useMemo(() => new Set(parts.filter((p) => !p.bom).map((p) => p.code.toUpperCase())), [parts]);
  const check = checkGrid(grid, new Set(nameOf.keys()), noBom);
  // Checks are per filled row; map them back onto the edit rows (blank rows have none).
  const checkOf = new Map<number, (typeof check.rows)[number]>();
  { let k = 0; rows.forEach((r, i) => { if (toGrid([r], weeks).rows.length) checkOf.set(i, check.rows[k++]); }); }
  const counts = { ok: check.rows.filter((c) => c.status === "ok").length, bom: check.needBom.length, error: check.rows.filter((c) => c.status === "error").length };
  const toAsk = check.needBom.filter((c) => requests[c]?.status !== "PENDING");
  const weekTotals = Array.from({ length: weeks }, (_, i) => grid.rows.reduce((a, r) => a + (r.weeks[i] && Number.isFinite(r.weeks[i]) ? r.weeks[i]! : 0), 0));
  const allTotal = grid.rows.reduce((a, r) => a + weekSum(r), 0);

  const load = (read: PoGrid, from: string) => {
    const g = trimWeeks(read);
    if (!g.rows.length) { setNote({ tone: "error", text: `No part rows found in the ${from}. Each row needs a part code, a part name and quantities.` }); return; }
    // A code we know shows our own part name, not the customer's wording.
    setRows(fromGrid(g).map((r) => ({ ...r, description: nameOf.get(normCode(r.code)) ?? r.description }))); setWeeks(g.weeks); setWeeksByHand(true); setDueDates([]); setSource("type");
    setNote({ tone: "ok", text: `Read ${g.rows.length} part${g.rows.length === 1 ? "" : "s"} from the ${from}. Check the rows below, then confirm.` });
  };
  const readPaste = (text: string) => load(parseSchedule(rowsFromText(text)), "pasted table");
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setNote(null);
    try {
      const body = new FormData(); body.set("file", file);
      const res = await fetch("/api/v1/customer-po-read", { method: "POST", body });
      const json = await res.json();
      if (!res.ok) setNote({ tone: "error", text: json.error ?? "Could not read the file." });
      else load(parseSchedule(json.rows), `file ${file.name}`);
    } catch { setNote({ tone: "error", text: "Could not send the file. Check the connection and try again." }); }
    setBusy(false);
  };
  const edit = (i: number, patch: Partial<EditRow>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  // Code and name go together: a part we know fills in the other one, and typing over a known part lets go of it.
  const setCode = (i: number, code: string) => {
    const was = nameOf.get(normCode(rows[i].code)), now = nameOf.get(normCode(code));
    edit(i, { code, ...(now ? { description: now } : was && rows[i].description === was ? { description: "" } : {}) });
  };
  const setName = (i: number, description: string) => {
    const same = parts.filter((p) => p.name.toUpperCase() === description.trim().toUpperCase());
    const known = nameOf.has(normCode(rows[i].code));
    edit(i, { description, ...(same.length === 1 ? { code: same[0].code } : known ? { code: "" } : {}) });
  };
  const pickPart = (i: number, p: PartOption) => edit(i, { code: p.code, description: p.name });
  const editWeek = (i: number, w: number, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, weeks: r.weeks.map((x, k) => (k === w ? v : x)) } : r)));
  const spread = (i: number) => {
    const t = parseQty(rows[i].total);
    if (!t) return;
    const s = spreadEvenly(t, weeks).map(String);
    edit(i, { weeks: [...s, ...Array(MAX_WEEKS - weeks).fill("")] });
  };

  const tab = (key: Source, label: string, Icon: typeof Keyboard) => (
    <button type="button" key={key} onClick={() => setSource(key)} aria-pressed={source === key}
      className={cn("flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-[15px] font-medium text-ink-2",
        source === key && "bg-surface font-semibold text-ink shadow-sm")}>
      <Icon size={16} aria-hidden /><span className="truncate">{label}</span>
    </button>
  );
  const numCls = "h-9 w-full min-w-[4.5rem] rounded-md border border-border bg-surface px-2 text-right font-mono text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-focus aria-[invalid=true]:border-danger-ink";

  return (
    <Form action={confirm} intents={{ draft: saveDraft, ask }} className="space-y-4">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <input type="hidden" name="grid" value={JSON.stringify(grid)} />

      <Card className="space-y-3">
        <h2 className="text-[17px] font-semibold">1 · PO details</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <Combobox name="customerId" label="Customer" required defaultValue={initial.customerId} placeholder="Choose the customer"
              searchPlaceholder="Search customers" emptyText="No customer matches"
              options={customers.map((c) => ({ value: c.id, label: c.name, hint: c.code }))} />
          </div>
          <label className="block text-[13px] font-semibold">PO number
            <input name="poNumber" required defaultValue={initial.poNumber} maxLength={40} placeholder="e.g. 4500012345" className={inputCls} />
          </label>
          <label className="block text-[13px] font-semibold">PO date
            <input name="poDate" type="date" required value={poDate} onChange={(e) => { setPoDate(e.target.value); fitWeeks(e.target.value, closeDate); }} className={inputCls} />
          </label>
          <ExplainField word="PO close target date"><label className="block text-[13px] font-semibold">PO close target date
            <input name="closeDate" type="date" required min={poDate || undefined} value={closeDate} onChange={(e) => { setCloseDate(e.target.value); fitWeeks(poDate, e.target.value); }} className={inputCls} />
            <span className="mt-1 block text-xs font-normal text-ink-3">Everything on the PO is due by this date</span>
          </label></ExplainField>
          <label className="block text-[13px] font-semibold md:col-span-3">Notes from the customer <span className="font-normal text-ink-3">(optional)</span>
            <input name="notes" defaultValue={initial.notes} maxLength={1000} placeholder="e.g. Test certificate and inspection report with every consignment" className={inputCls} />
          </label>
        </div>
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[17px] font-semibold">2 · Parts and delivery weeks</h2>
          <DownloadLink href="/api/v1/customer-po-template"><span className="text-sm font-semibold text-accent">Download the Excel template</span></DownloadLink>
        </div>
        <div className="flex gap-1 rounded-[10px] bg-surface-sunken p-1" role="group" aria-label="How to add the parts">
          {tab("type", "Type", Keyboard)}{tab("upload", "Upload Excel / CSV", FileSpreadsheet)}{tab("paste", "Paste from email", ClipboardPaste)}
        </div>

        {source === "paste" && (
          <div className="space-y-2">
            <p className="text-sm text-ink-2">Select the table in the customer&apos;s email (from the header row to the last part), copy it, and paste it here.</p>
            <textarea aria-label="Pasted table" value={paste} rows={6} placeholder="Paste here (Ctrl+V / Cmd+V)"
              onChange={(e) => setPaste(e.target.value)}
              onPaste={(e) => { const t = e.clipboardData.getData("text/plain"); if (t) { e.preventDefault(); setPaste(t); readPaste(t); } }}
              className={cn(inputCls, "font-mono text-xs")} />
            <button type="button" className={buttonClass({ variant: "secondary", size: "sm" })} onClick={() => readPaste(paste)} disabled={!paste.trim()}>Read the table</button>
          </div>
        )}
        {source === "upload" && (
          <div className="space-y-2">
            <p className="text-sm text-ink-2">Fill in the template (or the customer&apos;s own sheet with the same columns) and upload it. Nothing is saved until you confirm.</p>
            <input type="file" accept=".xlsx,.csv" aria-label="Excel or CSV file" disabled={busy}
              onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} className={cn(inputCls, "py-2.5 file:mr-3")} />
          </div>
        )}
        {note && (
          <p role="status" className={cn("rounded-lg px-3 py-2 text-sm", note.tone === "ok" ? "bg-ok-bg text-ok-ink" : "bg-danger-bg text-danger-ink")}>{note.text}</p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="flex flex-wrap gap-3">
            <span className="text-ok-ink">{counts.ok} ready</span>
            {counts.bom > 0 && <span className="font-semibold text-warn-ink">{counts.bom} need{counts.bom === 1 ? "s" : ""} a BOM</span>}
            {counts.error > 0 && <span className="font-semibold text-danger-ink">{counts.error} to fix</span>}
          </span>
          <span className="flex flex-wrap items-center gap-2" role="group" aria-label="Delivery weeks">
            <span className="w-full text-ink-3 sm:w-auto">{weeks} delivery week{weeks === 1 ? "" : "s"}</span>
            <button type="button" onClick={() => changeWeeks(-1)} disabled={weeks <= 1} className={buttonClass({ variant: "secondary", size: "sm" })}>− Delivery week</button>
            <button type="button" onClick={() => changeWeeks(1)} disabled={weeks >= MAX_WEEKS} className={buttonClass({ variant: "secondary", size: "sm" })}>+ Delivery week</button>
          </span>
        </div>

        <div className="relative overflow-x-auto rounded-[10px] border border-line">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="bg-surface-sunken text-left text-xs text-ink-3">
              <tr>
                <th className="w-8 px-2 py-2">#</th>
                <th className="px-2 py-2">Part code <Explain word="Part code" /></th>
                <th className="px-2 py-2">Part name <Explain word="Part name" /></th>
                <th className="px-2 py-2 text-right">Total <Explain word="Total" /></th>
                {Array.from({ length: weeks }, (_, w) => (
                  <th key={w} className="whitespace-nowrap px-1 py-2 text-left">
                    Delivery week {w + 1}
                    <input type="date" aria-label={`Delivery week ${w + 1} due date`} value={due[w] ?? ""} max={closeDate || undefined} disabled={!closes} onChange={(e) => setDue(w, e.target.value)}
                      title={closes ? `Due ${dayLabel(due[w])}` : "Set the PO close target date first"} aria-invalid={late.includes(w + 1) || undefined}
                      className={cn("mt-1 block h-8 w-full min-w-[8.5rem] rounded-md border border-border bg-surface px-2 text-xs font-normal disabled:opacity-60 aria-[invalid=true]:border-danger-ink", dueDates[w] && "border-primary")} />
                  </th>
                ))}
                <th className="px-2 py-2 text-right">Next month<span className="block font-normal">estimate</span></th>
                <th className="w-10 px-2 py-2"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const c = checkOf.get(i);
                const known = nameOf.get(normCode(r.code));
                return (
                  <tr key={i} className={cn("border-t border-line align-top", c?.status === "error" && "bg-danger-bg/40")}>
                    <td className="px-2 py-2 text-ink-3">
                      {c?.status === "ok" ? <CheckCircle2 size={16} className="text-ok-ink" aria-label="Ready" />
                        : c?.status === "error" ? <TriangleAlert size={16} className="text-danger-ink" aria-label="Needs fixing" />
                        : c ? <Clock size={16} className="text-warn-ink" aria-label="Needs a BOM" /> : i + 1}
                    </td>
                    <td className="px-2 py-1.5">
                      <PartInput label={`Row ${i + 1} part code`} by="code" value={r.code} parts={parts} onType={(v) => setCode(i, v)} onPick={(p) => pickPart(i, p)}
                        onNew={(v) => edit(i, { code: v, description: "" })} className="min-w-[8rem] font-mono" />
                    </td>
                    <td className="px-2 py-1.5">
                      <PartInput label={`Row ${i + 1} part name`} by="name" value={r.description} parts={parts} onType={(v) => setName(i, v)} onPick={(p) => pickPart(i, p)}
                        onNew={(v) => edit(i, { code: known ? "" : r.code, description: v })} className="min-w-[15rem]" />
                      {c && c.status !== "ok" && <RowNote status={c.status} message={c.message} request={requests[normCode(r.code)]} />}
                    </td>
                    <td className="px-1 py-1.5">
                      <input aria-label={`Row ${i + 1} total`} inputMode="numeric" value={r.total} placeholder={typedSum(r, weeks) ? String(typedSum(r, weeks)) : undefined} onChange={(e) => edit(i, { total: e.target.value })}
                        aria-invalid={Number.isNaN(parseQty(r.total)) || undefined} className={numCls} />
                      {!!parseQty(r.total) && typedSum(r, weeks) !== parseQty(r.total) && (
                        <button type="button" onClick={() => spread(i)} className="mt-1 text-xs font-semibold text-accent">Spread evenly</button>
                      )}
                    </td>
                    {Array.from({ length: weeks }, (_, w) => (
                      <td key={w} className="px-1 py-1.5">
                        <input aria-label={`Row ${i + 1} delivery week ${w + 1}`} inputMode="numeric" value={r.weeks[w]} onChange={(e) => editWeek(i, w, e.target.value)}
                          aria-invalid={Number.isNaN(parseQty(r.weeks[w])) || undefined} className={numCls} />
                      </td>
                    ))}
                    <td className="px-1 py-1.5">
                      <input aria-label={`Row ${i + 1} next month estimate`} inputMode="numeric" value={r.tentative} onChange={(e) => edit(i, { tentative: e.target.value })}
                        aria-invalid={Number.isNaN(parseQty(r.tentative)) || undefined} className={numCls} />
                    </td>
                    <td className="px-1 py-1.5">
                      <button type="button" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : [blank()]))}
                        className="grid size-9 place-items-center rounded-md text-ink-3 hover:bg-surface-sunken hover:text-danger-ink"><Trash2 size={16} aria-hidden /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-line bg-surface-sunken text-xs font-semibold">
              <tr>
                <td className="px-2 py-2" colSpan={3}>
                  <button type="button" onClick={() => setRows((rs) => [...rs, blank()])} className="inline-flex items-center gap-1 text-accent"><Plus size={14} aria-hidden /> Add a part</button>
                </td>
                <td className="px-2 py-2 text-right font-mono">{fmt(allTotal)}</td>
                {weekTotals.map((t, w) => <td key={w} className="px-2 py-2 text-right font-mono">{fmt(t)}</td>)}
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
        {late.length > 0 && <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger-ink">Delivery week {late.join(", ")} is due after the PO close target date. Change its date, or close the PO later.</p>}
        {early.length > 0 && <p role="status" className="rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn-ink">Delivery week {early.join(", ")} is due before the PO date. Change its date, use fewer delivery weeks, or close the PO later.</p>}
        <p className="text-xs text-ink-3">The last delivery week is due on the PO close target date and each one before it a week earlier. Change a date if the customer asked for another day. Confirmed quantities go to the plan and Materials to buy; Next month is the customer&apos;s estimate, not an order: it only helps you buy material early.</p>
      </Card>

      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-canvas/95 px-1 py-3 backdrop-blur">
        <span className="mr-auto min-w-0 flex-1 basis-72 text-sm">
          {grid.rows.length === 0 ? <span className="text-ink-3">Add at least one part to confirm.</span>
            : counts.error > 0 ? <span className="text-danger-ink">Fix {counts.error} row{counts.error === 1 ? "" : "s"} to confirm. You can save a draft any time.</span>
            : toAsk.length > 0 ? <span className="text-warn-ink">{toAsk.slice(0, 3).join(", ")}{toAsk.length > 3 ? ` and ${toAsk.length - 3} more` : ""} {toAsk.length === 1 ? "has" : "have"} no BOM. The admin creates it; this PO waits as a draft.</span>
            : counts.bom > 0 ? <span className="text-warn-ink">Waiting for the admin to create {counts.bom} BOM{counts.bom === 1 ? "" : "s"}. You can confirm the PO after that.</span> : null}
        </span>
        <button type="submit" name="intent" value="draft" formNoValidate className={buttonClass({ variant: "secondary" })}>Save as draft</button>
        {counts.error === 0 && toAsk.length > 0
          ? <button type="submit" name="intent" value="ask" className={buttonClass({ variant: "primary" })}>Save and ask for {toAsk.length === 1 ? "the BOM" : `${toAsk.length} BOMs`}</button>
          : <button type="submit" disabled={check.blocking > 0 || late.length > 0} className={buttonClass({ variant: "primary" })}>Confirm PO</button>}
      </div>
    </Form>
  );
}

/** Under a row: what is wrong with it, or how its BOM request stands. */
function RowNote({ status, message, request }: { status: "error" | "new" | "nobom"; message: string; request?: { status: "PENDING" | "REJECTED"; reason: string | null } }) {
  if (status === "error") return <span className="mt-0.5 block text-xs font-semibold text-danger-ink">{message}</span>;
  if (request?.status === "PENDING") return <span className="mt-0.5 block text-xs text-warn-ink">Asked the admin for the BOM</span>;
  if (request) return <span className="mt-0.5 block max-w-72 text-xs font-semibold text-danger-ink">The admin said no: {request.reason}</span>;
  return <span className="mt-0.5 block text-xs text-warn-ink">{message}</span>;
}

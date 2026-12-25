import { insertRun, machineFits, mouldClashes, removeRuns, soonest, whyNot, type PlanContext, type PlanPart, type PlanRun, type RunKind } from "./machine-plan";
import { allFrom, carried, newShorts, shortText, stopped, type PlanMaterials } from "./plan-materials";
import { dueEnd, fmtMoment, HOUR, parseMoment } from "./plant-time";

// A machine plan from Excel: reading the rows, and checking them against the machines, moulds and the plan so far. The review screen
// runs this on every edit and the server runs it again before saving, so both always agree.

export interface PlanSheetRow { machine: string; part: string; qty: string; start: string; po: string; hours: string; note: string }
export const BLANK_ROW: PlanSheetRow = { machine: "", part: "", qty: "", start: "", po: "", hours: "", note: "" };
export const MAX_PLAN_ROWS = 3000;

/** Column headings we understand, our template's first. Anything else in the file (mould, finish…) is for reading only. */
export const PLAN_COLUMNS: { key: keyof PlanSheetRow; title: string; also: string[] }[] = [
  { key: "machine", title: "Machine", also: ["machine code", "machine no", "press", "m/c"] },
  { key: "part", title: "Part", also: ["part code", "part no", "item", "item code", "product"] },
  { key: "qty", title: "Quantity", also: ["qty", "quantity (pcs)", "pcs", "plan qty"] },
  { key: "start", title: "Start", also: ["start time", "start date", "from", "date"] },
  { key: "po", title: "Customer PO", also: ["po", "po number", "po no", "customer po no"] },
  { key: "hours", title: "Hours (PM or trial only)", also: ["hours", "hrs"] },
  { key: "note", title: "Note", also: ["notes", "remarks", "remark"] },
];
const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_.]+/g, " ").trim();

export function readPlanRows(cells: string[][]): { rows: PlanSheetRow[]; error?: string } {
  const find = (row: string[]) => PLAN_COLUMNS.map((c) => { const names = [c.title, ...c.also].map(norm); return row.findIndex((x) => names.includes(norm(x))); });
  const at = cells.slice(0, 10).findIndex((r) => { const c = find(r); return c[0] >= 0 && c[1] >= 0; });
  if (at < 0) return { rows: [], error: "No Machine and Part columns found. Use the template, or name the columns Machine, Part and Quantity." };
  const cols = find(cells[at]);
  const rows = cells.slice(at + 1)
    .map((r) => Object.fromEntries(PLAN_COLUMNS.map((c, i) => [c.key, cols[i] < 0 ? "" : (r[cols[i]] ?? "").trim()])) as unknown as PlanSheetRow)
    .filter((r) => Object.values(r).some(Boolean))
    .map((r) => ({ ...r, start: r.start.replace(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?$/, (_, y, m, d, t) => `${d}/${m}/${y}${t ? ` ${t}` : ""}`) })); // Excel dates, shown day first
  if (rows.length === 0) return { rows, error: "The file has headings but no rows." };
  if (rows.length > MAX_PLAN_ROWS) return { rows: [], error: `The file has ${rows.length.toLocaleString("en-IN")} rows. The most at once is ${MAX_PLAN_ROWS.toLocaleString("en-IN")}; split it.` };
  return { rows };
}

/** One delivery date of a customer PO. `left` is what stock and running jobs don't cover: a job is for the first date that still needs parts. */
export interface PoLine { id: string; po: string; due: string; open: number; left: number }
export interface CheckedRow { status: "ok" | "warn" | "error"; messages: string[]; runId: string | null }
export interface PlanCheck { rows: CheckedRow[]; ctx: PlanContext; removed: PlanRun[]; errors: number }

const kindOf = (part: string): RunKind => (/^(pm|maintenance)$/i.test(part.trim()) ? "PM" : /^trial$/i.test(part.trim()) ? "TRIAL" : "JOB");
const number = (s: string) => Number(s.replace(/,/g, "").trim() || NaN);

/**
 * Works out the plan these rows make. Rows on a machine run in the order they are listed; a row without a start follows the one above
 * it on that machine. `replace` takes the machine's not-started jobs off first, between the first row's start and the last row's
 * finish; jobs before and after that stay. With `mat`, a job without material by its start is an error; rows are served in the order listed.
 * Maintenance and trials are only replaced by one in the file at the same time.
 */
export function checkPlan(rows: PlanSheetRow[], base: PlanContext, poLines: Record<string, PoLine[]>, replace: boolean, mat?: PlanMaterials): PlanCheck {
  const ctx0 = { ...base };
  const machines = new Map(ctx0.machines.map((m) => [m.code.toUpperCase(), m]));
  const parts = new Map<string, PlanPart>(Object.values(ctx0.parts).map((p) => [p.code.toUpperCase(), p]));
  const from = soonest(ctx0.now);
  const out: CheckedRow[] = rows.map(() => ({ status: "ok", messages: [], runId: null }));
  const say = (i: number, status: "warn" | "error", message: string) => { out[i].messages.push(message); if (out[i].status !== "error") out[i].status = status; };

  // What each delivery date still needs, less the waiting jobs that stay.
  const need = new Map(Object.values(poLines).flat().map((l) => [l.id, l.left]));
  const take = (lines: PoLine[], qty: number): string | null => {
    const first = lines.find((l) => need.get(l.id)! > 0) ?? lines.at(-1);
    for (const l of lines) { const t = Math.min(qty, need.get(l.id)!); need.set(l.id, need.get(l.id)! - t); qty -= t; }
    return first?.id ?? null;
  };
  const named = new Set(rows.map((r) => machines.get(r.machine.trim().toUpperCase())?.id));
  for (const r of ctx0.runs) if (r.kind === "JOB" && r.start >= ctx0.now && r.fgItemId && r.qty && !r.forStock && !(replace && named.has(r.machineId))) {
    const lines = poLines[r.fgItemId] ?? [];
    take([...lines.filter((l) => l.id === r.demandLineId), ...lines.filter((l) => l.id !== r.demandLineId)], r.qty);
  }

  // 1. Read each row into a run. The start is fixed later for rows that follow another one.
  const runs: (PlanRun & { row: number; given: boolean })[] = [];
  rows.forEach((r, i) => {
    const machine = machines.get(r.machine.trim().toUpperCase());
    if (!r.machine.trim()) say(i, "error", "Machine is missing.");
    else if (!machine) say(i, "error", `No machine called ${r.machine.trim()} is in service.`);
    const kind = kindOf(r.part);
    const part = parts.get(r.part.trim().toUpperCase());
    let qty: number | null = null, hours = 0;
    if (kind === "JOB") {
      if (!r.part.trim()) say(i, "error", "Part is missing.");
      else if (!part) say(i, "error", `${r.part.trim()} is not a part with a BOM, so there is no mould to plan.`);
      else if (!part.secPerPart) say(i, "error", whyNot(part, ctx0.machines));
      else if (machine && !machineFits(machine, part)) say(i, "error", `${machine.code} is ${machine.tonnage ?? "?"} T. ${part.mould} needs at least ${part.minTonnage} T.`);
      qty = number(r.qty);
      if (!Number.isInteger(qty) || qty <= 0 || qty > 1e8) say(i, "error", "Quantity must be a whole number above 0.");
    } else {
      hours = number(r.hours);
      if (!(hours > 0) || hours > 24 * 60) say(i, "error", "Give the hours for maintenance or a trial.");
    }
    let start = 0;
    const given = r.start.trim() !== "";
    if (given) {
      const t = parseMoment(r.start);
      if (!t) say(i, "error", `Start "${r.start.trim()}" is not a date we can read. Use 21/12/2026 08:00.`);
      else start = t.ms;
      // Today without a time means "from now"; an earlier start has passed.
      if (t && start < from) {
        if (t.hasTime || start + 24 * HOUR <= from) say(i, "warn", `${fmtMoment(start)} has passed, so it is planned from ${fmtMoment(from)}.`);
        start = from;
      }
    }
    let demandLineId: string | null = null;
    const forStock = kind === "JOB" && /^(for )?stock$/i.test(r.po.trim());
    if (forStock) { /* no order gets its parts */ } else if (kind === "JOB" && part && r.po.trim()) {
      const open = (poLines[part.fgItemId] ?? []).filter((l) => l.po.toUpperCase() === r.po.trim().toUpperCase());
      if (open.length === 0) say(i, "warn", `${r.po.trim()} has no open order for ${part.code}. It is planned without a PO.`);
      else demandLineId = take(open, qty || 0);
    } else if (kind === "JOB" && part) demandLineId = take(poLines[part.fgItemId] ?? [], qty || 0);
    if (out[i].status === "error" || !machine) return;
    out[i].runId = `new:${i}`;
    runs.push({ id: `new:${i}`, row: i, given, machineId: machine.id, kind, start, end: start + hours * HOUR, setupMin: 0, qty: kind === "JOB" ? qty : null, fgItemId: kind === "JOB" ? part!.fgItemId : null, mouldId: kind === "JOB" ? part!.mouldId : null, demandLineId, forStock, note: r.note.trim().slice(0, 200) });
  });

  // 2. Machine by machine: what the rows replace, then the rows themselves.
  let ctx: PlanContext = ctx0;
  const removed: PlanRun[] = [];
  for (const machineId of new Set(runs.map((r) => r.machineId))) {
    const mine = runs.filter((r) => r.machineId === machineId);
    const old = ctx0.runs.filter((r) => r.machineId === machineId);
    if (replace) {
      const alone = chain(mine, { ...ctx0, runs: [...ctx0.runs.filter((r) => r.machineId !== machineId), ...old.filter((r) => r.start < ctx0.now)] }, from);
      const placed = alone.runs.filter((r) => r.machineId === machineId && r.id.startsWith("new:"));
      const first = Math.min(...placed.map((r) => r.start)), last = Math.max(...placed.map((r) => r.end));
      const blocks = mine.filter((r) => r.kind !== "JOB");
      const gone = old.filter((r) => r.start >= ctx0.now && (r.kind === "JOB" ? r.start < last && r.end > first : blocks.some((b) => b.start < r.end && b.end > r.start)));
      removed.push(...gone);
      ctx = removeRuns(ctx, new Set(gone.map((r) => r.id)));
      ctx = chain(mine, ctx, from);
    } else {
      const tail = Math.max(from, ...old.map((r) => r.end));
      ctx = chain(mine, ctx, tail);
    }
  }

  // 3. What the planner should know about each row.
  const clashes = mouldClashes(ctx), dueOf = new Map(Object.values(poLines).flat().map((l) => [l.id, l.due]));
  const byId = new Map(ctx.runs.map((r) => [r.id, r]));
  for (const r of runs) {
    const p = byId.get(r.id)!;
    if (r.kind === "JOB" && r.given && p.start - r.start > 5 * 60_000) say(r.row, "warn", `The machine is busy then. It starts ${fmtMoment(p.start)}.`);
    if (r.kind !== "JOB" && ctx.runs.some((x) => x.id !== r.id && x.machineId === r.machineId && x.start < p.end && x.end > p.start)) { say(r.row, "error", "Something that can't move is already on this machine at that time."); }
    const due = r.demandLineId ? dueOf.get(r.demandLineId) : undefined;
    if (due && p.end > dueEnd(due)) say(r.row, "warn", `Finishes after the order is due (${due.split("-").reverse().join("/")}).`);
    if (clashes.has(r.id)) say(r.row, "warn", `The mould is on ${clashes.get(r.id)} at the same time.`);
  }
  if (mat) {
    const jobs = runs.filter((r) => r.kind === "JOB" && out[r.row].status !== "error"), added = jobs.flatMap((r) => byId.get(r.id) ?? []);
    const shorts = newShorts([...ctx.runs.filter((r) => !r.id.startsWith("new:")), ...added], jobs.sort((a, b) => a.row - b.row).map((r) => r.id), carried(mat, removed, added), ctx0.now);
    for (const r of jobs) {
      const s = shorts.get(r.id) ?? [], stop = stopped(s);
      if (s.length) say(r.row, stop ? "error" : "warn", `${!stop ? "Packing or regrind is short" : allFrom(s) ? `The material isn't in by its start, ${fmtMoment(byId.get(r.id)!.start)}` : "Not enough material"}. ${s.filter((x) => x.stops === stop).map(shortText).join(". ")}.`);
    }
  }
  return { rows: out, ctx, removed, errors: out.filter((r) => r.status === "error").length };
}

/** Adds one machine's rows in order. A row with no start of its own goes straight after the row before it. */
function chain(rows: (PlanRun & { given: boolean })[], ctx: PlanContext, from: number): PlanContext {
  let cur = ctx, after = from;
  for (const { given, ...r } of rows) {
    const start = given ? r.start : after;
    const len = r.kind === "JOB" ? 0 : r.end - r.start;
    const run: PlanRun = { id: r.id, machineId: r.machineId, kind: r.kind, start, end: start + len, setupMin: 0, qty: r.qty, fgItemId: r.fgItemId, mouldId: r.mouldId, demandLineId: r.demandLineId, forStock: r.forStock, note: r.note };
    cur = insertRun(cur, run);
    after = cur.runs.find((x) => x.id === r.id)!.end;
  }
  return cur;
}

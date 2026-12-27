import ExcelJS from "exceljs";
import type { PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { BLANK_ROW, PLAN_COLUMNS, type PlanSheetRow } from "@/lib/plan-sheet";
import { plantDay, toInput } from "@/lib/plant-time";
import { fastestSec } from "@/lib/machine-plan";
import { safeCell } from "./export-format";
import { planContext } from "./planning";

// The machine plan as an Excel file: the template for uploading one, filled with the jobs that haven't started. Reading it back is
// lib/plan-sheet.ts.

const EXTRA = ["Mould", "Mould change (min)", "Finish", "Part name"]; // for reading only; ignored on upload
/** Excel has no time zones: a cell shows the plant's clock. */
const cellDate = (ms: number) => new Date(`${toInput(ms)}:00.000Z`);

export async function planWorkbook(db: PrismaClient = defaultDb, now = new Date()): Promise<{ file: Buffer; name: string }> {
  const ctx = await planContext(db, now);
  const lines = await db.demandLine.findMany({ where: { id: { in: ctx.runs.map((r) => r.demandLineId).filter((x): x is string => !!x) } }, select: { id: true, customerRef: true, customerPo: { select: { poNumber: true } } } });
  const po = new Map(lines.map((l) => [l.id, l.customerPo?.poNumber ?? l.customerRef ?? ""]));
  const wb = new ExcelJS.Workbook();

  const ws = wb.addWorksheet("Plan");
  ws.addRow([...PLAN_COLUMNS.map((c) => c.title), ...EXTRA]).font = { bold: true };
  for (const m of ctx.machines) for (const r of ctx.runs.filter((x) => x.machineId === m.id && x.start >= ctx.now).sort((a, b) => a.start - b.start)) {
    const p = r.fgItemId ? ctx.parts[r.fgItemId] : undefined;
    const main: Record<keyof PlanSheetRow, string | number | Date> = {
      ...BLANK_ROW, machine: m.code, part: r.kind === "JOB" ? p?.code ?? "" : r.kind === "PM" ? "PM" : "Trial", qty: r.qty ?? "", start: cellDate(r.start),
      po: safeCell(r.forStock ? "Stock" : r.demandLineId ? po.get(r.demandLineId) ?? "" : ""), hours: r.kind === "JOB" ? "" : Math.round((r.end - r.start) / 36_000) / 100, note: safeCell(r.note),
    };
    ws.addRow([...PLAN_COLUMNS.map((c) => main[c.key]), p?.mould ?? "", r.kind === "JOB" ? r.setupMin : "", cellDate(r.end), safeCell(p?.name ?? "")]);
  }
  [12, 18, 12, 18, 20, 24, 28, 14, 20, 18, 40].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  for (const c of [4, 10]) ws.getColumn(c).numFmt = "dd/mm/yyyy hh:mm";
  for (const c of [8, 9, 10, 11]) ws.getColumn(c).font = { color: { argb: "FF64748B" } };
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];

  const help = wb.addWorksheet("How to fill");
  for (const line of [
    "One row per job: Machine, Part and Quantity. You don't enter how long it takes: the mould change, start and finish are worked out when you upload.",
    "Rows on a machine run in the order you list them. Leave Start empty and a job follows the one above it on that machine.",
    "Fill Start only when a job must not begin before that time, for example 21/12/2026 08:00.",
    "Customer PO is optional. Left empty, the job is for the order due first. Write Stock to make it for stock.",
    "For maintenance or a trial, write PM or Trial under Part and give the Hours.",
    "The plan can cover a few days, a month or longer. The grey columns are only for reading.",
    "Machines and parts are listed on the next two sheets.",
  ]) help.addRow([line]);
  help.getColumn(1).width = 120;

  const machines = wb.addWorksheet("Machines");
  machines.addRow(["Machine", "Tonnage"]).font = { bold: true };
  for (const m of ctx.machines) machines.addRow([m.code, m.tonnage ?? ""]);
  const parts = wb.addWorksheet("Parts");
  parts.addRow(["Part", "Name", "Mould", "Smallest machine (T)", "Seconds per part", "Mould change (min)"]).font = { bold: true };
  for (const p of Object.values(ctx.parts).sort((a, b) => a.code.localeCompare(b.code))) {
    parts.addRow([safeCell(p.code), safeCell(p.name), p.mould, p.minTonnage ?? "", fastestSec(p) === null ? "No cycle time" : Math.round(fastestSec(p)! * 100) / 100, p.changeMin ?? ctx.changeMin]);
  }
  [18, 40, 14, 20, 18, 20].forEach((w, i) => { parts.getColumn(i + 1).width = w; });
  return { file: Buffer.from(await wb.xlsx.writeBuffer()), name: `machine-plan-${plantDay(now.getTime())}.xlsx` };
}

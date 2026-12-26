import ExcelJS from "exceljs";
import Papa from "papaparse";

// Files for New Customer PO: the Excel template, and reading an uploaded sheet into plain cell text for lib/customer-po.ts.

export const TEMPLATE_HEADERS = ["part_code", "part_name", ...Array.from({ length: 12 }, (_, i) => `Delivery week ${i + 1}`), "total", "next month (estimate)"];
const gap = (n: number) => Array<null>(n).fill(null);

export async function customerPoTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Customer PO");
  ws.addRow(TEMPLATE_HEADERS).font = { bold: true };
  ws.addRow(["PART-A", "Example part A", 2500, 2500, 2500, 2500, ...gap(8), 10000, 12000]);
  ws.addRow(["PART-B", "Example part B", 500, 500, 500, 500, ...gap(8), 2000, null]);
  ws.columns.forEach((c, i) => { c.width = i === 1 ? 36 : i === 0 ? 16 : 12; });
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const help = wb.addWorksheet("How to fill");
  for (const line of [
    "One row per part. part_code is our part code (the same number as the customer's material code).",
    "Delivery week 1 to 12: quantity to deliver in each week. Leave the weeks you don't need at the end blank.",
    "Due dates: the last delivery week is due on the PO close target date, and each one before it a week earlier. Change them on the screen if needed.",
    "total: the customer's confirmed quantity for the PO. Optional; if given, the weeks must add up to it.",
    "next month (estimate): what the customer expects to order in the month after the PO closes. Optional and not an order; it only helps to buy material early.",
    "Replace the two example rows. The PO close target date, customer and PO number are chosen on the screen.",
  ]) help.addRow([line]);
  help.getColumn(1).width = 110;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Plain text of a cell: formula results and rich text read as their shown value. */
function text(v: unknown, withTime = false): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) { // Excel keeps times as fractions of a day: round to the minute
    const iso = new Date(Math.round(v.getTime() / 60_000) * 60_000).toISOString();
    return withTime && iso.slice(11, 16) !== "00:00" ? iso.slice(0, 16) : iso.slice(0, 10);
  }
  if (typeof v === "object") {
    const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((r) => r.text).join("");
    return text(o.result ?? o.text ?? "", withTime);
  }
  return String(v).trim();
}

/** Every row of the first sheet (xlsx) or the file (csv) as cell text, header rows included. `withTime` keeps the time of a date cell. */
export async function readCells(buffer: Buffer, fileName: string, withTime = false): Promise<string[][]> {
  const name = fileName.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    const parsed = Papa.parse<string[]>(buffer.toString("utf8").replace(/^﻿/, ""), { skipEmptyLines: "greedy" });
    return parsed.data.map((r) => r.map((c) => String(c ?? "").trim()));
  }
  if (!name.endsWith(".xlsx")) throw new Error("Upload a .xlsx or .csv file.");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new Error("The Excel file could not be read. Save it as .xlsx and try again.");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The Excel file has no sheets.");
  const rows: string[][] = [];
  ws.eachRow((r) => {
    const cells: string[] = [];
    for (let c = 1; c <= r.cellCount; c++) cells.push(text(r.getCell(c).value, withTime));
    if (cells.some((c) => c !== "")) rows.push(cells);
  });
  return rows;
}

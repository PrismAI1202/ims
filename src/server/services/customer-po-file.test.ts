import { describe, expect, it } from "vitest";
import { customerPoTemplate, readCells } from "./customer-po-file";
import { parseSchedule } from "@/lib/customer-po";

describe("customer PO files", () => {
  it("the template reads back into the grid: 12 week columns, total and tentative", async () => {
    const g = parseSchedule(await readCells(await customerPoTemplate(), "customer-po-template.xlsx"));
    const n8 = Array<null>(8).fill(null);
    expect(g.weeks).toBe(12);
    expect(g.rows).toEqual([
      { code: "PART-A", description: "Example part A", weeks: [2500, 2500, 2500, 2500, ...n8], total: 10000, tentative: 12000 },
      { code: "PART-B", description: "Example part B", weeks: [500, 500, 500, 500, ...n8], total: 2000, tentative: null },
    ]);
  });
  it("reads a csv the same way", async () => {
    const csv = "part_code,description,wk1,wk2,wk3,wk4,wk5,total,tentative_next_month\nPART-A,Part A,\"1,000\",1000,,,,2000,\n";
    expect(parseSchedule(await readCells(Buffer.from(csv), "po.csv")).rows[0]).toMatchObject({ code: "PART-A", weeks: [1000, 1000, ...Array(10).fill(null)], total: 2000 });
  });
  it("refuses other file types", async () => {
    await expect(readCells(Buffer.from("x"), "po.pdf")).rejects.toThrow(/xlsx or .csv/);
  });
});

import { describe, expect, it } from "vitest";
import { restock, type RestockIn } from "./consumables";

const base: RestockIn = { have: 100, coming: 0, used: 60, days: 30, reorderPoint: 0, maxStock: 0, leadTimeDays: 10, packSize: null, uom: "NOS" };

describe("restock", () => {
  it("waits while the stock outlasts a delivery", () => {
    expect(restock(base)).toEqual({ perDay: 2, lasts: 50, order: 0 });
  });
  it("orders about a month of use in whole packs when it won't", () => {
    expect(restock({ ...base, have: 20 })).toEqual({ perDay: 2, lasts: 10, order: 60 });
    expect(restock({ ...base, have: 20, packSize: 50 }).order).toBe(100);
  });
  it("counts what is already ordered", () => {
    expect(restock({ ...base, have: 20, coming: 60 }).order).toBe(0);
  });
  it("follows the reorder point before any use is recorded, and asks for nothing without either", () => {
    expect(restock({ ...base, have: 5, used: 0, reorderPoint: 10, maxStock: 40 })).toEqual({ perDay: 0, lasts: null, order: 35 });
    expect(restock({ ...base, have: 0, used: 0 }).order).toBe(0);
  });
});

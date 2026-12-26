import { describe, expect, it } from "vitest";
import { dispatchBoard, lineState, type BoardLineIn } from "./dispatch-board";

const zero = { ready: 0, waiting: 0, held: 0, stock: 0, loose: 0, checking: 0, toCome: 0 };
const line = (over: Partial<BoardLineIn>): BoardLineIn => ({
  id: "x", poKey: "P1", po: "P1", customerId: "c1", customer: "Apex", fgItemId: "f", code: "FG-1", name: "Clip", due: "2027-01-05", open: 100, ...zero, toCome: 100, ...over,
});

describe("dispatch board", () => {
  it("says what stops a delivery, the nearest step first", () => {
    expect(lineState({ ...zero, open: 100, ready: 100 })).toBe("ready");
    expect(lineState({ ...zero, open: 100, ready: 40, waiting: 60 })).toBe("part");
    expect(lineState({ ...zero, open: 100, waiting: 100 })).toBe("pdi");
    expect(lineState({ ...zero, open: 100, loose: 50, toCome: 50 })).toBe("pack");
    expect(lineState({ ...zero, open: 100, held: 100 })).toBe("hold");
    expect(lineState({ ...zero, open: 100, toCome: 100 })).toBe("make");
  });

  it("groups by customer and PO, customers with something to load first, and filters", () => {
    const rows = [
      line({ id: "a", customerId: "c1", customer: "Apex", due: "2026-12-20" }),
      line({ id: "b", customerId: "c2", customer: "Bharat", poKey: "Q", po: "Q", ...zero, ready: 100 }),
      line({ id: "c", customerId: "c2", customer: "Bharat", poKey: "Q", po: "Q", code: "FG-2", ...zero, ready: 30, waiting: 70 }),
    ];
    const all = dispatchBoard(rows, "2026-12-26");
    expect(all.map((c) => [c.customer, c.readyParts, c.readyLines, c.pendingLines, c.late])).toEqual([["Bharat", 130, 2, 1, 0], ["Apex", 0, 0, 1, 1]]);
    expect(all[0].pos).toMatchObject([{ po: "Q", ready: 130, open: 200 }]);
    expect(dispatchBoard(rows, "2026-12-26", "ready").map((c) => c.pos.flatMap((p) => p.lines.map((l) => l.id)))).toEqual([["b", "c"]]);
    expect(dispatchBoard(rows, "2026-12-26", "pending").flatMap((c) => c.pos.flatMap((p) => p.lines.map((l) => l.id)))).toEqual(["c", "a"]);
  });
});

import { describe, expect, it } from "vitest";
import { storeTodos, type TodoInput, type TodoSlip } from "./store-todo";

const now = new Date("2026-12-27T06:00:00Z");
const base: TodoInput = { now, slips: [], pos: [], staging: [], gate: 0, held: 0, slipsOut: 0, toOrder: [], posToApprove: 0, toCount: 0, toRestock: 0, toRelease: 0 };
const slip = (over: Partial<TodoSlip> = {}): TodoSlip => ({ id: "s1", number: "MR-1", machine: "M-1", job: "PRD-A08 · PO-9", startsAt: null, waitedMin: 90, supply: "all", lines: [{ itemId: "pb", code: "PB-1", uom: "NOS", left: 7000, have: 9000, pendingQc: 0 }], ...over });
const po = (id: string, expected: string | null, itemId = "x") => ({ id, number: `PO-${id}`, supplier: "Supplier E", expected, items: [{ itemId, code: itemId.toUpperCase() }] });

describe("storeTodos", () => {
  it("nothing to do is an empty list", () => expect(storeTodos(base)).toEqual([]));
  it("leaves out an order whose truck is at the dock, says so on the slip that waits for it, and asks for the GRN", () => {
    const none = slip({ supply: "none", lines: [{ itemId: "pb", code: "PB-1", uom: "NOS", left: 7000, have: 0, pendingQc: 0 }] });
    const list = storeTodos({ ...base, gate: 1, held: 2, slips: [none], pos: [{ ...po("a", "2026-12-20", "pb"), atDock: true }] });
    expect(list.map((t) => [t.key, t.href])).toEqual([["gate", "/receive?show=dock"], ["rtv", "/receive?tab=returns"], ["mr-s1", "/purchase/a"]]);
    expect(list[2].sub).toContain("at the dock on PO-a");
  });
  it("says what to give, to which machine and for which job", () => {
    const [t] = storeTodos({ ...base, slips: [slip()] });
    expect(t).toMatchObject({ when: "now", title: "Issue 7,000 NOS PB-1 to M-1", action: "Issue", href: "/issue-desk?slip=s1" });
    expect(t.sub).toBe("MR-1 · PRD-A08 · PO-9 · waiting 1 h");
  });
  it("a slip with no stock says what it waits for, and its order becomes the one to receive first", () => {
    const none = slip({ supply: "none", lines: [{ itemId: "pb", code: "PB-1", uom: "NOS", left: 7000, have: 0, pendingQc: 0 }] });
    const list = storeTodos({ ...base, slips: [none], pos: [po("a", "2026-12-20"), po("b", "2027-01-20", "pb"), po("c", "2027-02-20")] });
    expect(list.map((t) => t.key)).toEqual(["po-b", "po-a", "mr-s1"]); // c is weeks away and nothing waits for it
    expect(list[0].sub).toContain("a machine waits for it");
    expect(list[2]).toMatchObject({ when: "blocked", title: "7,000 NOS PB-1 to M-1: none in stock", action: "See the order", href: "/purchase/b" });
    expect(list[2].sub).toContain("on order, PO-b from Supplier E, due 20 Jan");
  });
  it("tells apart stock that waits for QA and stock nobody ordered", () => {
    const line = { itemId: "pb", code: "PB-1", uom: "NOS", left: 5, have: 0 };
    expect(storeTodos({ ...base, slips: [slip({ supply: "none", lines: [{ ...line, pendingQc: 9 }] })] })[0].sub).toContain("waiting for QA to pass it");
    expect(storeTodos({ ...base, slips: [slip({ supply: "none", lines: [{ ...line, pendingQc: 0 }] })] })[0]).toMatchObject({ action: "See the slip", sub: expect.stringContaining("not on order") });
  });
  it("a part-covered slip can be issued, and names what is short", () => {
    const t = storeTodos({ ...base, slips: [slip({ supply: "some", lines: [{ itemId: "a", code: "RM-1", uom: "KG", left: 50, have: 80, pendingQc: 0 }, { itemId: "b", code: "PB-1", uom: "NOS", left: 10, have: 0, pendingQc: 0 }] })] })[0];
    expect(t.title).toBe("Issue 50 KG RM-1 to M-1");
    expect(t.sub).toContain("not enough PB-1");
  });
  it("groups passed lots by the store they go to, and leaves out lots QA still has", () => {
    const lot = (category: string, state: "qc" | "store") => ({ category, state, since: new Date("2026-12-25T06:00:00Z") });
    const list = storeTodos({ ...base, staging: [lot("BOP", "store"), lot("RM_RESIN", "store"), lot("PACKAGING", "store"), lot("BOP", "qc")] });
    expect(list.map((t) => t.title)).toEqual(["Count and store 2 lots in RM", "Count and store 1 lot in PKG"]);
    expect(list[0].sub).toContain("oldest 2 days");
  });
});

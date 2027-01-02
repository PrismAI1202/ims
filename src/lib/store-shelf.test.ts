import { describe, expect, it } from "vitest";
import { levelBar, matchesStatus, needsAttention, shelfState, storeNote, storeWork, type ShelfItem } from "./store-shelf";

const base = { have: 0, need: 0, order: 0, min: 0, rop: 0, max: 0, other: 0 };
const rm = (x: Partial<typeof base>) => shelfState("RM", { ...base, min: 100, rop: 200, max: 1000, ...x });

describe("how a bought item stands", () => {
  it("is short only by what neither the stock nor the orders on their way cover", () => {
    expect(rm({ have: 300, need: 1000, order: 200 }).label).toBe("Short 500");
    expect(rm({ have: 300, need: 1000, order: 5000 }).label).toBe("Low after orders");
  });
  it("below the minimum: says when more is on the way", () => {
    expect(rm({ have: 50 }).label).toBe("Below minimum");
    expect(rm({ have: 50, order: 500 }).label).toBe("Low, on the way");
    expect(rm({ have: 0, order: 500 }).label).toBe("Out, on the way");
  });
  it("looks at what is left after orders, so a full shelf that orders empty is not 'more than needed'", () => {
    expect(rm({ have: 5000, need: 4950 }).label).toBe("Low after orders");
    expect(rm({ have: 5000 })).toMatchObject({ label: "More than needed", tone: "info" });
    expect(rm({ have: 150 }).label).toBe("Time to reorder");
    expect(rm({ have: 600 }).label).toBe("Enough");
  });
  it("without levels it can still be short for orders", () => {
    expect(shelfState("RM", { ...base, have: 10 }).label).toBe("No levels set");
    expect(shelfState("RM", base).label).toBe("Empty");
    expect(shelfState("RM", { ...base, have: 10, need: 15 }).label).toBe("Short 5");
    expect(shelfState("REGRIND", { ...base, have: 10 }).label).toBe("In stock");
  });
});

describe("how a finished part stands", () => {
  it("counts FG first and WIP for the rest, so the same shortage is not told twice as different numbers", () => {
    const fg = (have: number, other: number) => shelfState("FG", { ...base, need: 100, have, other }).label;
    const wip = (have: number, other: number) => shelfState("WIP", { ...base, need: 100, have, other }).label;
    expect(fg(100, 0)).toBe("Covers orders");
    expect(fg(40, 60)).toBe("Rest is in WIP");
    expect(wip(60, 40)).toBe("Covers orders");
    expect(fg(40, 20)).toBe("Short 40");
    expect(wip(20, 40)).toBe("Short 40");
    expect(wip(20, 100)).toBe("In stock");
  });
});

describe("attention, filters, bar and panel note", () => {
  it("only shortages and low stock need attention", () => {
    expect(needsAttention(rm({ have: 50 }))).toBe(true);
    expect(needsAttention(rm({ have: 5000 }))).toBe(false);
    expect(needsAttention(rm({ have: 600 }))).toBe(false);
  });
  it("filters by the status shown, whatever its number, and by the levels Home links to", () => {
    const i = { ...base, have: 210, need: 400, today: 20, rop: 200, level: "GREEN" } as ShelfItem, s = shelfState("RM", i);
    expect(s.label).toBe("Short 190");
    expect(matchesStatus("Short", i, s)).toBe(true);
    expect(matchesStatus("RED", i, s)).toBe(false);
    expect(matchesStatus("TODAY", i, s)).toBe(true);
    expect(matchesStatus("", i, s)).toBe(true);
  });
  it("keeps the marker on the bar", () => {
    expect(levelBar({ have: 600, need: 100, min: 100, rop: 200, max: 1000 })).toEqual({ min: 10, rop: 20, left: 50 });
    expect(levelBar({ have: 0, need: 100, min: 100, rop: 0, max: 1000 })).toEqual({ min: 10, rop: 10, left: 0 });
    expect(levelBar({ have: 5, need: 0, min: 0, rop: 0, max: 0 })).toBeNull();
  });
  it("says what waits in each store", () => {
    expect(storeNote({ items: 19, toStore: 3, attention: 1 })).toEqual({ text: "3 lots to store, 1 item needs attention", urgent: true });
    expect(storeNote({ items: 4, toStore: 0, attention: 0, toCount: 4 })).toEqual({ text: "4 to count today", urgent: true });
    expect(storeNote({ items: 4, toStore: 0, attention: 0 }).text).toBe("All fine");
    expect(storeNote({ items: 0, toStore: 0, attention: 0 }).text).toBe("Nothing kept here yet");
  });
});

describe("how much waits in a store", () => {
  const low = { ...base, min: 100, rop: 200, max: 1000, have: 50 } as ShelfItem, fine = { ...low, have: 600 } as ShelfItem;
  it("adds up what its line in the left panel says", () => {
    expect(storeWork({ kind: "RM", sections: ["stock", "staging"] }, { items: [low, fine], toStore: 3 })).toEqual({ toStore: 3, attention: 1, toCount: 0, toMove: 0, total: 4 });
    expect(storeWork({ kind: "CONSUMABLES", sections: ["stock", "staging"] }, { items: [fine], toStore: 0 }, { toCount: 2 }).total).toBe(2);
    expect(storeWork({ kind: "WIP", sections: ["stock", "staging", "send"] }, { items: [], toStore: 1 }, { toMove: 3 })).toMatchObject({ toMove: 3, total: 4 });
  });
  it("leaves out staging for a store that has none", () => {
    expect(storeWork({ kind: "FG", sections: ["stock"] }, { items: [], toStore: 5 }).total).toBe(0);
  });
});

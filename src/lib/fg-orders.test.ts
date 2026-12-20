import { describe, expect, it } from "vitest";
import { fillOrders, suggestBoxes, type BoxSum } from "./fg-orders";

const order = (id: string, due: string, open: number, poKey = id) => ({ id, poKey, fgItemId: "f", due, open });
const box = (qty: number, poKey: string | null, pdi: BoxSum["pdi"] = "ok"): BoxSum => ({ fgItemId: "f", poKey, pdi, qty });
const fill = (orders: ReturnType<typeof order>[], boxes: BoxSum[], loose: number | number[] = 0, size = 100) => fillOrders(orders, boxes, new Map([["f", [loose].flat()]]), new Map([["f", size]]));

describe("fillOrders", () => {
  it("counts a box for its own PO, and gives loose parts to the order due first", () => {
    const { rows, looseLeft } = fill([order("b", "2026-12-30", 300), order("a", "2026-12-21", 300)], [box(200, "b")], 350);
    expect(rows.map((r) => [r.id, r.ready, r.loose, r.toCome, r.state])).toEqual([["a", 0, 300, 0, "pack"], ["b", 200, 50, 50, "come"]]);
    expect(looseLeft.get("f")).toBe(0);
  });
  it("offers boxes for stock, passed ones first, and never counts a box twice", () => {
    const { rows } = fill([order("a", "2026-12-21", 250), order("b", "2026-12-22", 250)], [box(200, null), box(200, null, "wait")]);
    expect(rows.map((r) => [r.stock, r.toCome, r.state])).toEqual([[250, 0, "pack"], [150, 100, "pack"]]);
  });
  it("is with QA when all is boxed but not passed, and held boxes don't count", () => {
    const { rows } = fill([order("a", "2026-12-21", 200), order("b", "2026-12-22", 200), order("c", "2026-12-23", 100)], [box(100, "a"), box(100, "a", "wait"), box(200, "b", "hold"), box(100, "c")]);
    expect(rows.map((r) => [r.state, r.held, r.toCome])).toEqual([["qa", 0, 0], ["come", 200, 200], ["ready", 0, 0]]);
  });
  it("shares a PO's boxes over its deliveries, and keeps loose parts no order needs", () => {
    const { rows, looseLeft } = fill([order("w1", "2026-12-21", 100, "po"), order("w2", "2026-12-28", 100, "po")], [box(150, "po")], 80);
    expect(rows.map((r) => [r.ready, r.loose, r.state])).toEqual([[100, 0, "ready"], [50, 50, "pack"]]);
    expect(looseLeft.get("f")).toBe(30);
  });
});

describe("what can be packed now", () => {
  it("needs a full box from one lot, or enough to finish the order", () => {
    const state = (loose: number[], open = 300) => fill([order("a", "2026-12-21", open)], [], loose).rows[0].state;
    expect([state([60, 60]), state([100]), state([60, 60], 120), state([20])]).toEqual(["come", "pack", "pack", "come"]);
  });
});

describe("parts QA hasn't passed", () => {
  it("count as with QA, not as loose, and say which orders their lot is for", () => {
    const { rows, checkFor } = fillOrders([order("b", "2026-12-30", 100), order("a", "2026-12-21", 100), order("c", "2026-12-31", 100)], [], new Map([["f", [50]]]), new Map([["f", 50]]), new Map([["f", [{ lot: "q1", free: 120 }]]]));
    expect(rows.map((r) => [r.id, r.loose, r.checking, r.toCome, r.state])).toEqual([["a", 50, 50, 0, "pack"], ["b", 0, 70, 30, "come"], ["c", 0, 0, 100, "come"]]);
    expect(checkFor.get("q1")!.map((o) => o.id)).toEqual(["a", "b"]);
  });
  it("leave an order with QA when that is all it waits for", () => {
    expect(fillOrders([order("a", "2026-12-21", 100)], [], new Map(), new Map(), new Map([["f", [{ lot: "q", free: 100 }]]])).rows[0].state).toBe("qa");
    expect(fillOrders([order("a", "2026-12-21", 100)], [], new Map([["f", [17]]]), new Map([["f", 50]]), new Map([["f", [{ lot: "q", free: 100 }]]])).rows[0]).toMatchObject({ loose: 17, checking: 83, state: "qa" });
  });
});

describe("suggestBoxes", () => {
  const lot = (free: number) => ({ lot: "L", bin: "B", free });
  it("uses the oldest lots first and part-fills only the box that finishes the order", () => {
    expect(suggestBoxes([lot(250), lot(300)], 100, 350)).toEqual([{ boxes: 2, partBox: 50 }, { boxes: 1, partBox: 0 }]);
  });
  it("finishes an order from one lot when it can, else with a small box from each", () => {
    expect(suggestBoxes([lot(10), lot(20)], 100, 15)).toEqual([{ boxes: 0, partBox: 0 }, { boxes: 0, partBox: 15 }]);
    expect(suggestBoxes([lot(10), lot(20)], 100, 25)).toEqual([{ boxes: 0, partBox: 10 }, { boxes: 0, partBox: 15 }]);
    expect(suggestBoxes([lot(60), lot(60)], 100, 120)).toEqual([{ boxes: 0, partBox: 60 }, { boxes: 0, partBox: 60 }]);
    expect(suggestBoxes([lot(10)], 100, 50)).toEqual([{ boxes: 0, partBox: 0 }]);
  });
  it("suggests nothing without a box size, and at most 200 boxes", () => {
    expect(suggestBoxes([lot(250)], 0, 100)).toEqual([{ boxes: 0, partBox: 0 }]);
    expect(suggestBoxes([lot(500)], 1, 500)).toEqual([{ boxes: 200, partBox: 0 }]);
  });
});

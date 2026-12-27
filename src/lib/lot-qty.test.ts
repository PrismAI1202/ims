import { expect, it } from "vitest";
import { lotQty } from "./lot-qty";

it("prints what is held, not what came in", () => {
  expect(lotQty({ receivedQty: 900, balances: [{ qty: "880" }], packs: [] })).toBe(880);
  expect(lotQty({ receivedQty: 40000, balances: [{ qty: 0 }], packs: [{ balances: [{ qty: 600 }] }, { balances: [{ qty: 564 }] }] })).toBe(1164);
  expect(lotQty({ receivedQty: 900, balances: [], packs: [] })).toBe(900); // all gone: what it was
});

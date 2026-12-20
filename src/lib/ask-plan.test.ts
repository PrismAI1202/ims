import { describe, expect, it } from "vitest";
import { askTotals, suggestRequests, urgencyOf, type AskJob } from "./ask-plan";
import { HOUR } from "./plant-time";

const NOW = Date.parse("2026-12-20T17:00:00Z");
const line = (code: string, ask: number) => ({ line: { itemId: code, code, name: code, category: "RM_RESIN", kind: "RESIN" as const, uom: "KG", pct: 100, qtyPerPart: null, packSize: null }, need: ask, asked: 0, given: 0, ask, packs: null });
const job = (id: string, startsIn: number, o: Partial<AskJob> = {}): AskJob => ({ id, start: NOW + startsIn * HOUR, end: NOW + (startsIn + 24) * HOUR, state: "ask", machine: "M-01", lines: [line("PP", 10)], stock: { PP: 15 }, short: [], ...o });

describe("urgencyOf", () => {
  it("goes by when the machine needs the material, then by the store", () => {
    expect([job("a", -2), job("b", 0), job("c", 23), job("d", 24), job("e", -2, { state: "more" }), job("f", -2, { state: "part" }), job("g", 3, { state: "waiting" }), job("h", 3, { state: "given" })].map((j) => urgencyOf(j, NOW)))
      .toEqual(["now", "now", "soon", "later", "now", "waiting", "waiting", "given"]);
  });
});

describe("suggestRequests", () => {
  it("puts each job in one suggestion, most urgent first", () => {
    const s = suggestRequests([job("far", 60), job("ahead", 30), job("grew", 30, { state: "more" }), job("soon2", 9), job("soon1", 3), job("run", -5), job("sent", -5, { state: "waiting" })], NOW);
    expect(s.map((x) => [x.key, x.jobs.map((j) => j.id)])).toEqual([["now", ["run"]], ["soon", ["soon1", "soon2"]], ["changed", ["grew"]], ["ahead", ["ahead"]]]);
  });
  it("suggests nothing when everything is asked for", () => expect(suggestRequests([job("a", 1, { state: "given" })], NOW)).toEqual([]));
});

describe("askTotals", () => {
  it("adds up shared materials and what the stores are short of, shortages first", () => {
    const t = askTotals([job("a", 1, { lines: [line("CTN", 4), line("PP", 10), line("MB", 0)] }), job("b", 2, { lines: [line("CTN", 2), line("PP", 10.5)], short: [{ code: "PP", qty: 5.5 }] })]);
    expect(t.map((x) => [x.code, x.qty, x.short, x.jobs])).toEqual([["PP", 20.5, 5.5, 2], ["CTN", 6, 0, 2]]);
    expect(askTotals([job("a", 1, { lines: [line("MB", 1), line("PP", 50)] })]).map((x) => x.code)).toEqual(["PP", "MB"]);
  });
});

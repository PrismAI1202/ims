import { describe, expect, it } from "vitest";
import { allocatePart, deliveryState, poStatus, type LineIn, type PartPools } from "./po-progress";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const TODAY = d("2026-12-16");
const line = (id: string, customerId: string, due: string, qty: number, shipped = 0): LineIn => ({ id, customerId, dueDate: d(due), qty, shipped });
const pools = (over: Partial<PartPools> = {}): PartPools => ({ packed: new Map(), qcPassed: 0, waitingQc: 0, planned: [], ...over });

describe("allocatePart", () => {
  it("fills the oldest-due delivery first: packed (same customer), QC passed, waiting QC, then the plan", () => {
    const out = allocatePart(
      [line("w2", "C1", "2026-12-14", 2500), line("w1", "C1", "2026-12-07", 2500, 2500), line("w3", "C1", "2026-12-21", 2500), line("w4", "C1", "2026-12-28", 2500)],
      pools({
        packed: new Map([["C1", 1000]]), qcPassed: 1500, waitingQc: 800,
        planned: [{ day: "2026-12-16", qty: 1000, machine: "M-1" }, { day: "2026-12-17", qty: 1000, machine: "M-1" }],
      }),
      TODAY,
    );
    expect(out.get("w1")).toMatchObject({ delivered: 2500, packed: 0, qcPassed: 0, toDo: 0 });
    expect(out.get("w2")).toMatchObject({ delivered: 0, packed: 1000, qcPassed: 1500, waitingQc: 0, assembly: 0, wip: 0, planned: 0, notPlanned: 0 });
    expect(out.get("w3")).toMatchObject({ waitingQc: 800, planned: 1700, readyBy: "2026-12-17", mouldingNow: ["M-1"], notPlanned: 0 });
    expect(out.get("w4")).toMatchObject({ planned: 300, readyBy: "2026-12-17", mouldingNow: [], notPlanned: 2200 });
  });

  it("credits stock and plan days linked to a week to that week first, even when an older week is open", () => {
    const out = allocatePart(
      [line("old", "C1", "2026-12-07", 1000), line("po", "C2", "2026-12-21", 1000)],
      pools({
        qcPassed: 200,
        planned: [{ day: "2026-12-18", qty: 500, machine: "M-2" }],
        linked: new Map([["po", { packed: new Map(), qcPassed: 300, waitingQc: 0, planned: [{ day: "2026-12-16", qty: 600, machine: "M-1" }] }]]),
      }),
      TODAY,
    );
    expect(out.get("po")).toMatchObject({ qcPassed: 300, planned: 600, linked: 900, readyBy: "2026-12-16", mouldingNow: ["M-1"], notPlanned: 100 });
    expect(out.get("old")).toMatchObject({ qcPassed: 200, planned: 500, linked: 0, readyBy: "2026-12-18", notPlanned: 300 });
  });

  it("whatever a linked week doesn't need goes to the oldest open week", () => {
    const out = allocatePart(
      [line("old", "C1", "2026-12-07", 1000), line("po", "C1", "2026-12-21", 400)],
      pools({ linked: new Map([
        ["po", { packed: new Map(), qcPassed: 0, waitingQc: 0, planned: [{ day: "2026-12-17", qty: 1000, machine: "M-1" }] }],
        ["shipped-line", { packed: new Map([["C1", 250]]), qcPassed: 0, waitingQc: 0, planned: [] }],
      ]) }),
      TODAY,
    );
    expect(out.get("po")).toMatchObject({ planned: 400, linked: 400, notPlanned: 0 });
    expect(out.get("old")).toMatchObject({ packed: 250, planned: 600, linked: 0, notPlanned: 150 });
  });

  it("uses parts at assembly and in WIP before the plan, without calling them ready", () => {
    const p = allocatePart([line("a", "C1", "2026-12-21", 100)], pools({ qcPassed: 10, assembly: 30, wip: 40, planned: [{ day: "2026-12-18", qty: 50, machine: "M-1" }] }), TODAY).get("a");
    expect(p).toMatchObject({ qcPassed: 10, assembly: 30, wip: 40, planned: 20, notPlanned: 0 });
  });

  it("packed boxes only count for the customer they were packed for", () => {
    const out = allocatePart([line("a", "C1", "2026-12-07", 100), line("b", "C2", "2026-12-08", 100)], pools({ packed: new Map([["C2", 100]]) }), TODAY);
    expect(out.get("a")).toMatchObject({ packed: 0, notPlanned: 100 });
    expect(out.get("b")).toMatchObject({ packed: 100, notPlanned: 0 });
  });

  it("a fully shipped line takes nothing from the pools", () => {
    const out = allocatePart([line("a", "C1", "2026-12-07", 100, 100), line("b", "C1", "2026-12-14", 100)], pools({ qcPassed: 100 }), TODAY);
    expect(out.get("a")).toMatchObject({ delivered: 100, qcPassed: 0 });
    expect(out.get("b")).toMatchObject({ qcPassed: 100 });
  });
});

describe("poStatus", () => {
  const p = (o: Partial<Parameters<typeof poStatus>[0][number]>) => ({ dueDate: "2026-12-21", qty: 100, delivered: 0, packed: 0, qcPassed: 0, waitingQc: 0, assembly: 0, wip: 0, planned: 0, notPlanned: 100, readyBy: null, ...o });
  it("delivered when everything is shipped", () => expect(poStatus([p({ delivered: 100, notPlanned: 0 })], TODAY)).toBe("delivered"));
  it("overdue when a past-due week is not fully shipped", () => expect(poStatus([p({ dueDate: "2026-12-10", packed: 100, notPlanned: 0 })], TODAY)).toBe("overdue"));
  it("at risk when the plan finishes after the due date, or a week due within 14 days is not planned", () => {
    expect(poStatus([p({ planned: 100, notPlanned: 0, readyBy: "2026-12-22" })], TODAY)).toBe("at-risk");
    expect(poStatus([p({ dueDate: "2026-12-28" })], TODAY)).toBe("at-risk");
  });
  it("not started when nothing is made, planned or shipped and the first due is more than 14 days away", () => {
    expect(poStatus([p({ dueDate: "2027-01-20" })], TODAY)).toBe("not-started");
  });
  it("on track otherwise", () => expect(poStatus([p({ planned: 100, notPlanned: 0, readyBy: "2026-12-18" })], TODAY)).toBe("on-track"));
});

describe("moulding now", () => {
  it("needs the job to have started, not only to be planned for today", () => {
    const on = (started: boolean) => allocatePart([line("a", "C1", "2026-12-21", 100)], pools({ planned: [{ day: "2026-12-16", qty: 100, machine: "M-1", started }] }), TODAY).get("a")!;
    expect(on(true).mouldingNow).toEqual(["M-1"]);
    expect(on(false)).toMatchObject({ mouldingNow: [], planned: 100, readyBy: "2026-12-16" });
  });
});

describe("deliveryState", () => {
  const w = (over: object) => ({ delivered: 0, packed: 0, qcPassed: 0, waitingQc: 0, assembly: 0, wip: 0, planned: 0, notPlanned: 0, toDo: 100, linked: 0, readyBy: null, mouldingNow: [], dueDate: "2026-12-20", qty: 100, ...over });
  const say = (over: object, sentOn: string | null = null) => { const s = deliveryState(w(over), "2026-12-16", sentOn); return `${s.status} | ${s.detail}`; };
  it("judges what has left by the day it left", () => {
    expect(say({ delivered: 100, toDo: 0 }, "2026-12-20")).toBe("On time | Sent 20 Dec");
    expect(say({ delivered: 100, toDo: 0 }, "2026-12-22")).toBe("Overdue | Sent 22 Dec, 2 days late");
    expect(say({ delivered: 100, toDo: 0 })).toMatch(/^Delivered/);
  });
  it("says the worst thing true of what is still to send", () => {
    expect(say({ dueDate: "2026-12-15", packed: 100 })).toBe("Overdue | 100 to send, 1 day overdue");
    expect(say({ planned: 60, notPlanned: 40, readyBy: "2026-12-23" })).toBe("At risk | The plan ends 23 Dec");
    expect(say({ planned: 60, notPlanned: 40, readyBy: "2026-12-18" })).toBe("Not planned | 40 of 100 not planned");
    expect(say({ notPlanned: 100 })).toMatch(/^Not planned/);
    expect(say({ planned: 50, waitingQc: 50, readyBy: "2026-12-18", mouldingNow: ["M-1"] })).toBe("In production | On M-1 now, 50 at QA");
    expect(say({ planned: 100, readyBy: "2026-12-18" })).toBe("On time | Planned to be made by 18 Dec");
    expect(say({ packed: 100 })).toBe("On time | Ready to send");
  });
});

import { describe, expect, it } from "vitest";
import { defaultPackSize, stageOf, waitingOf } from "./staging";

describe("stage track", () => {
  it("puts bought lots at IQC, then Count once QA released them", () => {
    expect(stageOf("RM", { qc: "PENDING_QC", count: null, returned: false })).toMatchObject({ steps: ["PO", "GRN", "IQC", "Count", "Label", "Bin"], at: 2, blocked: false });
    expect(stageOf("RM", { qc: "APPROVED", count: null, returned: false })).toMatchObject({ steps: ["PO", "IQC", "GRN", "Count", "Label", "Bin"], at: 3, blocked: false });
    expect(stageOf("PKG", { qc: "REJECTED", count: null, returned: false })).toMatchObject({ at: 2, blocked: true });
  });
  it("holds a lot whose count difference waits for approval", () => {
    expect(stageOf("RM", { qc: "APPROVED", count: "SUBMITTED", returned: false })).toMatchObject({ at: 3, blocked: true });
  });
  it("uses the return steps for regrind and returned BOPs, and the moulding steps for WIP", () => {
    expect(stageOf("REGRIND", { qc: "APPROVED", count: null, returned: true })).toMatchObject({ steps: ["Received", "QA", "Weigh", "Label", "Bin"], at: 2 });
    expect(stageOf("RM", { qc: "PENDING_QC", count: null, returned: true })).toMatchObject({ steps: ["Received", "QA", "Weigh", "Label", "Bin"], at: 1 });
    expect(stageOf("WIP", { qc: "APPROVED", count: null, returned: false }).steps[0]).toBe("Moulded");
  });
});

describe("default pack size", () => {
  it("takes the item's own pack size first", () => {
    expect(defaultPackSize("KG", 500, { packSize: 20 })).toBe(20);
  });
  it("suits the unit otherwise", () => {
    expect(defaultPackSize("KG", 500)).toBe(25);
    expect(defaultPackSize("KG", 500, { regrind: true })).toBe(5);
    expect(defaultPackSize("KG", 12)).toBe(5);
    expect(defaultPackSize("NOS", 5000)).toBe(500);
    expect(defaultPackSize("NOS", 400)).toBe(100);
    expect(defaultPackSize("CANS", 40)).toBe(12);
    expect(defaultPackSize("PAIRS", 40)).toBe(50);
    expect(defaultPackSize("MTR", 40)).toBe(10);
  });
});

describe("waiting", () => {
  it("is amber after a day", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    expect(waitingOf(new Date("2026-12-20T09:00:00Z"), now)).toEqual({ hours: 3, late: false, label: "3 h" });
    expect(waitingOf(new Date("2026-12-18T10:00:00Z"), now)).toEqual({ hours: 50, late: true, label: "2 d 2 h" });
  });
});

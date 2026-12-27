import { describe, expect, it } from "vitest";
import { creditShipments, resolveStages, statusLine, traceHref } from "./trace";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("resolveStages", () => {
  it("marks what comes next, and a stage that was passed without a record", () => {
    expect(resolveStages(["todo", "done", "todo", "done", "todo", "todo"])).toEqual(["gap", "done", "gap", "done", "next", "todo"]);
  });
  it("has no next stage while one is in progress", () => {
    expect(resolveStages(["done", "active", "todo"])).toEqual(["done", "active", "todo"]);
  });
  it("starts at the first stage when nothing has happened", () => {
    expect(resolveStages(["todo", "todo"])).toEqual(["next", "todo"]);
  });
  it("says where it stands", () => {
    expect(statusLine(["done", "gap", "done", "next"])).toBe("Stage 3 of 4 done · Material receipt & IQC");
    expect(statusLine(["done", "active", "todo"])).toBe("Stage 2 of 3 in progress · Production plan");
  });
});

describe("creditShipments", () => {
  const lines = [
    { id: "late", due: d("2026-12-20"), createdAt: d("2026-12-01"), shipped: 50 },
    { id: "early", due: d("2026-12-10"), createdAt: d("2026-12-02"), shipped: 100 },
    { id: "open", due: d("2026-12-30"), createdAt: d("2026-12-02"), shipped: 0 },
  ];
  it("credits loads to the oldest due line first, splitting one across two lines", () => {
    const got = creditShipments(lines, [{ id: "dc2", at: d("2026-12-12"), qty: 90 }, { id: "dc1", at: d("2026-12-09"), qty: 60 }]);
    expect(got.get("early")).toEqual(["dc1", "dc2"]);
    expect(got.get("late")).toEqual(["dc2"]);
    expect(got.has("open")).toBe(false);
  });
});

describe("traceHref", () => {
  it("escapes the code and leaves out what is empty", () => {
    expect(traceHref("PO 1/W2", { part: "FG-1", lot: undefined })).toBe("/trace?q=PO+1%2FW2&part=FG-1");
  });
});

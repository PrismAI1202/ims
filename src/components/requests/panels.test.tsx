// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { JobRow } from "@/server/services/job-materials";
import { ExtraPanel } from "./extra-panel";
import { ReturnPanel, type OutLot } from "./return-panel";

const NOW = Date.parse("2026-12-20T17:00:00Z");
const job = {
  id: "j1", machine: "M-01", start: NOW - 1000, end: NOW + 3_600_000, running: true, qty: 1000, part: { code: "P-1", name: "Nozzle", mould: "MD-1" },
  orders: [{ shares: [{ delivery: { customer: "Acme" } }] }], pos: ["PO-77"], po: "PO-77", stock: { pp: 500 },
  lines: [{ line: { itemId: "pp", code: "RM-PP", name: "PP", category: "RM_RESIN", uom: "KG", packSize: 25 } }],
} as unknown as JobRow;
const lot = (o: Partial<OutLot>): OutLot => ({ key: "a", slip: "IS-1", lot: "L-1", code: "RM-PP", name: "PP", category: "RM_RESIN", store: "rm", uom: "KG", out: 12, left: 20, issued: 25, returned: 0, day: "2026-12-19", machine: "M-01", part: "Nozzle", po: "PO-77", bin: "RM-02", ...o });

describe("ExtraPanel", () => {
  it("asks for nothing until the PO and product are chosen", () => {
    render(<ExtraPanel jobs={[job]} items={[]} now={NOW} closeHref="/requests" action={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Ask the store" })).toBeNull();
  });
  it("shows the PO and customer, and sends the job, the quantities and the reason", async () => {
    const action = vi.fn();
    render(<ExtraPanel jobs={[job]} items={[]} first="j1" now={NOW} closeHref="/requests" action={action} />);
    expect(screen.getByText("PO-77")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Extra PP" }), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask the store" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Fill in the highlighted field: Why you need it.");
    fireEvent.click(screen.getByRole("radio", { name: "Start-up scrap" }));
    fireEvent.click(screen.getByRole("button", { name: "Ask the store" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    const f = action.mock.calls[0][0] as FormData;
    expect([f.get("planSlotId"), f.getAll("itemId"), f.getAll("qty"), f.get("reason")]).toEqual(["j1", ["pp"], ["10"], "Start-up scrap"]);
  });
});

describe("ReturnPanel", () => {
  const bins = [{ code: "RM-01", store: "rm" }, { code: "RM-02", store: "rm" }, { code: "PK-01", store: "pkg" }, { code: "X-1", store: null }];
  it("finds material by its PO and returns it against its slip, into the bin its lot is in", async () => {
    const action = vi.fn();
    render(<ReturnPanel lots={[lot({}), lot({ key: "b", lot: "L-2", name: "HIPS", po: null, part: null })]} bins={bins} closeHref="/requests" action={action} />);
    expect(screen.getByText("Not linked to a PO (older request)")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "po-77" } });
    expect(screen.queryByText("HIPS")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /PO-77, Nozzle/ }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["RM-01", "RM-02"]);
    fireEvent.click(screen.getByRole("button", { name: "Return to the stores" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    const f = action.mock.calls[0][0] as FormData;
    expect([f.get("lot"), f.get("slip"), f.get("qty"), f.get("bin")]).toEqual(["L-1", "IS-1", "12", "RM-02"]);
  });
});

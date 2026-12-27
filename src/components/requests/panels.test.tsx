// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { JobRow } from "@/server/services/job-materials";
import { AskPanel } from "./ask-panel";
import { RunPicker } from "./run-picker";
import { ReturnPanel, type OutLot } from "./return-panel";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (real) => ({ ...(await real<object>()), useRouter: () => ({ push }) }));

const NOW = Date.parse("2026-12-20T17:00:00Z");
const mat = (itemId: string, name: string, category: string, stage: string, need: number, asked = 0) => ({ line: { itemId, code: itemId.toUpperCase(), name, category, kind: category === "PACKAGING" ? "PACKAGING" : category === "BOP" ? "BOP" : "RESIN", uom: category === "RM_RESIN" ? "KG" : "NOS", packSize: null, stage }, need, asked, given: 0, ask: need - asked, packs: null });
const job = (o: object = {}) => ({
  id: "j1", run: "RUN-7", machine: "M-01", start: NOW - 1000, end: NOW + 3_600_000, running: true, ended: false, qty: 1000, part: { code: "P-1", name: "Nozzle", mould: "MD-1" },
  orders: [{ shares: [{ delivery: { customer: "Acme" } }] }], pos: ["PO-77"], po: "PO-77", stock: { pp: 500, clip: 100, box: 90 }, before: {}, short: [], requests: [],
  lines: [mat("pp", "PP", "RM_RESIN", "MOULDING", 50)], later: [mat("clip", "Clip", "BOP", "ASSEMBLY", 1000), mat("box", "Box", "PACKAGING", "PACKING", 20)], ...o,
}) as unknown as JobRow;
const lot = (o: Partial<OutLot>): OutLot => ({ key: "a", slip: "IS-1", lot: "L-1", code: "RM-PP", name: "PP", category: "RM_RESIN", store: "rm", uom: "KG", out: 12, left: 20, issued: 25, returned: 0, day: "2026-12-19", machine: "M-01", part: "Nozzle", po: "PO-77", bin: "RM-02", ...o });

const sent = (action: ReturnType<typeof vi.fn>) => { const f = action.mock.calls[0][0] as FormData; return { items: f.getAll("itemId"), stages: f.getAll("stage"), qty: f.getAll("qty"), reason: f.get("reason"), id: f.get("id") }; };

describe("AskPanel", () => {
  it("puts only moulding on the slip until assembly or packaging is ticked", async () => {
    const action = vi.fn();
    render(<AskPanel job={job()} action={action} />);
    expect(screen.getByRole("spinbutton", { name: "Quantity of Clip to ask for" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ask the store for 1 material" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "All of Packaging" }));
    fireEvent.click(screen.getByRole("button", { name: "Ask the store for 2 materials" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    expect(sent(action)).toMatchObject({ items: ["pp", "box"], stages: ["MOULDING", "PACKING"], qty: ["50", "20"], reason: null });
  });
  it("asks why only for what is beyond the need", async () => {
    const action = vi.fn();
    render(<AskPanel job={job()} action={action} />);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Quantity of PP to ask for" }), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Start-up scrap" }));
    fireEvent.click(screen.getByRole("button", { name: /Ask the store/ }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    expect(sent(action)).toMatchObject({ qty: ["60"], reason: "Start-up scrap" });
  });
  it("opens a slip as it was sent, and holds what the store has given", async () => {
    const action = vi.fn(), slip = { id: "r1", number: "MR-1", status: "PARTIAL" as const, parts: 1000, jobQty: 1000, lines: [{ itemId: "pp", stage: "MOULDING" as const, qty: 50, issued: 10 }] };
    render(<AskPanel job={job({ requests: [slip], lines: [mat("pp", "PP", "RM_RESIN", "MOULDING", 50, 50)] })} action={action} editing={slip} />);
    expect(screen.getByRole("checkbox", { name: "PP on this slip" })).toBeDisabled();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Quantity of PP to ask for" }), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    expect(sent(action)).toMatchObject({ id: "r1", qty: ["40"] });
  });
});

describe("RunPicker", () => {
  it("finds runs for a PO and for stock in one search, by run number", () => {
    render(<RunPicker runs={[job(), job({ id: "j2", run: "RUN-8", pos: [], po: "stock", orders: [], running: false, start: NOW + 9e6 })]} closeHref="/requests" />);
    fireEvent.click(screen.getByRole("combobox", { name: /Which run is it for/ }));
    fireEvent.change(screen.getByPlaceholderText(/^Search by run/), { target: { value: "for stock" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringMatching(/^RUN-8: Nozzle, M-01For stock/)]);
    fireEvent.click(screen.getByRole("option"));
    expect(push).toHaveBeenCalledWith("/requests?job=j2", { scroll: false });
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

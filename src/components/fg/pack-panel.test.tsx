// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PackPanel, type PackOrder } from "./pack-panel";

vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

const part = { fgItemId: "f", code: "FG-1", name: "Clip", customer: "Acme", boxSize: 100, withQa: 0, lots: [{ lot: "L-1", bin: "FG-01", free: 250 }, { lot: "L-2", bin: "FG-02", free: 300 }] };
const orders: PackOrder[] = [
  { id: "a", po: "PO-1", due: "2026-12-18", customer: "Acme", loose: 350, checking: 0, toCome: 0, open: 350 }, { id: "b", po: "PO-2", due: "2026-12-30", customer: "Acme", loose: 100, checking: 0, toCome: 100, open: 200 },
];
const show = (first: string | null, action = vi.fn()) => { render(<PackPanel part={part} orders={orders} first={first} choices={[]} today="2026-12-20" closeHref="/fg" action={action} />); return action; };
const sent = (a: ReturnType<typeof vi.fn>) => { const f = a.mock.calls[0][0] as FormData; return [f.getAll("demandLineId"), f.get("qtyPerBox"), f.getAll("lot"), f.getAll("bin"), f.getAll("boxes"), f.getAll("partBox")]; };

describe("PackPanel", () => {
  it("fills in the boxes for the PO and sends them", async () => {
    const action = show("a");
    expect(screen.getByRole("checkbox", { name: /PO-1/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Pack 4 boxes" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    expect(sent(action)).toEqual([["a", "a"], "100", ["L-1", "L-2"], ["FG-01", "FG-02"], ["2", "1"], ["50", "0"]]);
  });
  it("works the boxes out again for another PO, and for stock packs only full boxes", async () => {
    const action = show("a");
    fireEvent.click(screen.getByRole("checkbox", { name: /PO-1/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /PO-2/ }));
    expect(screen.getByRole("button", { name: "Pack 2 boxes" })).toBeEnabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /PO-2/ }));
    expect(screen.getByRole("button", { name: "Choose a PO, or For stock" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /For stock/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pack 5 boxes" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    expect(sent(action)).toEqual([["", ""], "100", ["L-1", "L-2"], ["FG-01", "FG-02"], ["2", "3"], ["0", "0"]]);
  });
  it("packs several deliveries together, the one due first getting its boxes first", async () => {
    const action = show("b");
    fireEvent.click(screen.getByRole("checkbox", { name: /PO-1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pack 6 boxes" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    // PO-1 takes 250 of L-1 and 100 of L-2; PO-2's 200 come from what is left of L-2.
    expect(sent(action)).toEqual([["a", "a", "b", "b"], "100", ["L-1", "L-2", "L-1", "L-2"], ["FG-01", "FG-02", "FG-01", "FG-02"], ["2", "1", "0", "2"], ["50", "0", "0", "0"]]);
  });
  it("won't pack more than a lot holds across the deliveries", () => {
    show("a");
    fireEvent.click(screen.getByRole("checkbox", { name: /PO-2/ }));
    fireEvent.change(screen.getByRole("spinbutton", { name: /Full boxes from L-1 for PO-2/ }), { target: { value: "1" } });
    expect(screen.getByText(/L-1 has only 250 loose parts/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Pack/ })).toBeDisabled();
  });
  it("says when more is packed than the PO needs, and won't pack nothing", () => {
    show("b");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Full boxes from L-2" }), { target: { value: "1" } });
    expect(screen.getByText(/100 more than the PO needs/)).toBeInTheDocument();
    for (const n of ["L-1", "L-2"]) fireEvent.change(screen.getByRole("spinbutton", { name: `Full boxes from ${n}` }), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Enter the boxes to pack" })).toBeDisabled();
  });
  it("says the parts are on hold when QA has stopped all of them", () => {
    render(<PackPanel part={{ ...part, lots: [], withQa: 1200 }} orders={orders} first="a" choices={[]} today="2026-12-20" closeHref="/fg" action={vi.fn()} />);
    expect(screen.getByText(/1,200 loose parts of FG-1 are on hold by QA/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pack/ })).toBeNull();
  });
});

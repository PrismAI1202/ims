// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DataTable, type Column } from "./data-table";

type Lot = { id: string; lot: string; material: string; qty: string };
const ROWS: Lot[] = [
  { id: "1", lot: "RM-2412-0087", material: "PP grey granules", qty: "1,500 kg" },
  { id: "2", lot: "RM-2412-0086", material: "ABS natural", qty: "750 kg" },
];
const COLS: Column<Lot>[] = [
  { key: "lot", header: "Lot no.", cell: (r) => r.lot, mono: true, card: "code" },
  { key: "material", header: "Material", cell: (r) => r.material, card: "title" },
  { key: "qty", header: "Qty", cell: (r) => r.qty, align: "right", card: "meta" },
];
const LABELS = { selected: (n: number) => `${n} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id: string) => `Select ${id}` };

describe("DataTable", () => {
  it("renders the same rows as a table and as phone cards", () => {
    render(<DataTable caption="Lots" rows={ROWS} rowId={(r) => r.id} columns={COLS} labels={LABELS} />);
    const table = screen.getByRole("table", { name: "Lots" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("list", { name: "Lots" }).querySelectorAll("li")).toHaveLength(2);
  });
  it("selecting rows shows the bulk bar and runs the action with the ids", async () => {
    const onRun = vi.fn();
    render(<DataTable caption="Lots" rows={ROWS} rowId={(r) => r.id} columns={COLS} labels={LABELS} selectable bulk={[{ label: "Move", onRun, primary: true }]} />);
    const table = screen.getByRole("table");
    await userEvent.click(within(table).getByRole("checkbox", { name: "Select 1" }));
    expect(screen.getAllByText("1 selected").length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Move" })[0]);
    expect(onRun).toHaveBeenCalledWith(["1"]);
  });
  it("select all ticks every row and Clear empties it", async () => {
    render(<DataTable caption="Lots" rows={ROWS} rowId={(r) => r.id} columns={COLS} labels={LABELS} selectable bulk={[{ label: "Move", onRun: () => {} }]} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getAllByText("2 selected").length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Clear" })[0]);
    expect(screen.queryByText("2 selected")).toBeNull();
  });
  it("shows the empty message when there are no rows", () => {
    render(<DataTable caption="Lots" rows={[]} rowId={(r: Lot) => r.id} columns={COLS} labels={LABELS} empty={<p>No lots match</p>} />);
    expect(screen.getAllByText("No lots match").length).toBeGreaterThan(0);
  });
  it("a row that opens on click also opens from the keyboard", async () => {
    const onOpen = vi.fn();
    render(<DataTable caption="Lots" rows={ROWS} rowId={(r) => r.id} columns={COLS} labels={LABELS} onOpen={onOpen} />);
    const row = within(screen.getByRole("table")).getAllByRole("row")[1];
    row.focus();
    expect(document.activeElement).toBe(row);
    await userEvent.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledWith(ROWS[0]);
  });
});

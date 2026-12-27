// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { SortTable, StackTable } from "./data-table";

const Rows = ({ rows }: { rows: [string, string, string][] }) => (
  <>
    <thead><tr><th>Box</th><th>Qty</th><th>Label</th><th></th></tr></thead>
    <tbody>
      {rows.map(([box, qty, when]) => <tr key={box}><td>{box}</td><td data-sort={when || undefined}>{qty}</td><td>Print</td><td><button>Remove</button></td></tr>)}
      {rows.length === 0 && <tr><td colSpan={4}>Nothing yet.</td></tr>}
    </tbody>
  </>
);
const boxes = () => screen.getAllByRole("row").slice(1).map((r) => r.querySelector("td")!.textContent);
const DATA: [string, string, string][] = [["BOX-10", "1,200 kg", ""], ["BOX-9", "90 kg", ""], ["BOX-1", "—", ""]];

describe("a table written as plain rows", () => {
  it("sorts by a column title, turns round on the second click, and keeps empty cells last", async () => {
    render(<SortTable><Rows rows={DATA} /></SortTable>);
    const qty = screen.getByRole("columnheader", { name: /Qty/ });
    await userEvent.click(qty);
    expect(boxes()).toEqual(["BOX-9", "BOX-10", "BOX-1"]);
    expect(qty.getAttribute("aria-sort")).toBe("ascending");
    await userEvent.click(qty);
    expect(boxes()).toEqual(["BOX-10", "BOX-9", "BOX-1"]);
  });
  it("works from the keyboard", async () => {
    render(<SortTable><Rows rows={DATA} /></SortTable>);
    screen.getByRole("columnheader", { name: /Box/ }).focus();
    await userEvent.keyboard("{Enter}");
    expect(boxes()).toEqual(["BOX-1", "BOX-9", "BOX-10"]);
  });
  it("leaves alone columns with nothing to sort by", async () => {
    render(<SortTable><Rows rows={DATA} /></SortTable>);
    const label = screen.getByRole("columnheader", { name: "Label" });
    expect(label.hasAttribute("data-sortable")).toBe(false);
    await userEvent.click(label);
    expect(boxes()).toEqual(["BOX-10", "BOX-9", "BOX-1"]);
  });
  it("stays sorted when the server sends different rows, and survives an empty table", async () => {
    const { rerender } = render(<StackTable><Rows rows={DATA} /></StackTable>);
    await userEvent.click(screen.getByRole("columnheader", { name: /Qty/ }));
    rerender(<StackTable><Rows rows={[["BOX-12", "500 kg", ""], ["BOX-10", "1,200 kg", ""], ["BOX-9", "90 kg", ""]]} /></StackTable>);
    expect(boxes()).toEqual(["BOX-9", "BOX-12", "BOX-10"]);
    rerender(<StackTable><Rows rows={[]} /></StackTable>);
    expect(boxes()).toEqual(["Nothing yet."]);
  });
  it("sorts by data-sort when a cell has one", async () => {
    render(<SortTable><Rows rows={[["B", "Monday", "2026-12-21"], ["A", "Friday", "2026-12-18"]]} /></SortTable>);
    await userEvent.click(screen.getByRole("columnheader", { name: /Qty/ }));
    expect(boxes()).toEqual(["A", "B"]);
  });
  it("gives a phone a list to pick the column from", async () => {
    render(<StackTable><Rows rows={DATA} /></StackTable>);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Sort by/ }), "Box");
    expect(boxes()).toEqual(["BOX-1", "BOX-9", "BOX-10"]);
  });
});

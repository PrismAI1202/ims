// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Combobox } from "./combobox";

const MATERIALS = [
  { value: "m1", label: "PP grey granules H110MA", hint: "RM-PP-0012 · 1,240 kg" },
  { value: "m2", label: "ABS natural", hint: "RM-ABS-0004" },
  { value: "m3", label: "PP black masterbatch", hint: "RM-MB-0031" },
];
const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);

describe("Combobox", () => {
  it("finds by any part of the name or code and posts the value", async () => {
    render(<form data-testid="f"><Combobox name="itemId" label="Material" options={MATERIALS} placeholder="Pick a material"
      searchPlaceholder="Type name or code" emptyText="No material matches" /></form>);
    await userEvent.click(screen.getByRole("combobox", { name: /Material/ }));
    await userEvent.type(screen.getByPlaceholderText("Type name or code"), "MB-0031");
    expect(screen.queryByRole("option", { name: /ABS natural/ })).toBeNull();
    await userEvent.click(screen.getByRole("option", { name: /PP black masterbatch/ }));
    expect(data().get("itemId")).toBe("m3");
  });
  it("never matches the hidden id: typing Customer F must not offer Customer C", async () => {
    render(<Combobox name="customerId" label="Customer" options={[{ value: "cmxf1", label: "Customer C" }, { value: "cmxa2", label: "Customer F" }]} placeholder="Pick" searchPlaceholder="Type" emptyText="None" />);
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.type(screen.getByPlaceholderText("Type"), "Customer F");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("Customer F")]);
  });
  it("lists recent picks first", async () => {
    render(<form data-testid="f"><Combobox name="itemId" label="Material" options={MATERIALS} recent={["m2"]} recentLabel="Recent" allLabel="All"
      placeholder="Pick" searchPlaceholder="Type" emptyText="None" /></form>);
    await userEvent.click(screen.getByRole("combobox"));
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("ABS natural");
  });
  it("offers Add new with what was typed", async () => {
    const onCreate = vi.fn();
    render(<form data-testid="f"><Combobox name="itemId" label="Material" options={MATERIALS} placeholder="Pick" searchPlaceholder="Type"
      emptyText="None" create={{ label: (q) => `Add new material "${q}"`, onCreate }} /></form>);
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.type(screen.getByPlaceholderText("Type"), "PC clear");
    await userEvent.click(screen.getByRole("button", { name: 'Add new material "PC clear"' }));
    expect(onCreate).toHaveBeenCalledWith("PC clear");
  });
  it("posts a pre-filled value untouched", () => {
    render(<form data-testid="f"><Combobox name="itemId" label="Material" options={MATERIALS} defaultValue="m2" placeholder="Pick"
      searchPlaceholder="Type" emptyText="None" /></form>);
    expect(data().get("itemId")).toBe("m2");
    expect(screen.getByRole("combobox")).toHaveTextContent("ABS natural");
  });
});

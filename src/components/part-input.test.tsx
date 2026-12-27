// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PartInput } from "./part-input";

const parts = [{ code: "PRD-1", name: "Front clip", bom: true }, { code: "PRD-2", name: "Rear clip", bom: false }];
const show = (value: string) => {
  const on = { onType: vi.fn(), onPick: vi.fn(), onNew: vi.fn() };
  render(<PartInput label="Part" by="code" value={value} parts={parts} {...on} />);
  const input = screen.getByRole("combobox", { name: "Part" });
  fireEvent.click(input);
  return { on, input };
};

describe("PartInput", () => {
  it("finds a part by words from its name and picks it with the keyboard", () => {
    const { on, input } = show("clip rear");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("PRD-2"), expect.stringContaining("New product")]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(on.onPick).toHaveBeenCalledWith(parts[1]);
  });
  it("offers a new product for a code we don't have, and not for one we do", () => {
    const { on } = show("NEW-9");
    fireEvent.click(screen.getByRole("option", { name: /New product/ }));
    expect(on.onNew).toHaveBeenCalledWith("NEW-9");
  });
  it("an exact code is not a new product", () => {
    show("prd-1");
    expect(screen.queryByRole("option", { name: /New product/ })).toBeNull();
  });
});

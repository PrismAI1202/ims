// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PresetEditor, type EditorItem, type EditorPreset } from "./preset-editor";

afterEach(cleanup);
// jsdom has neither, and the lists ask for both
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
Element.prototype.scrollIntoView ??= () => {};
const resin = { id: "p1", name: "Resin Test", draft: false };
const item = (code: string, tagged = false): EditorItem => ({ id: code, code, name: `${code} name`, category: "RM_RESIN", stages: ["IQC"], presets: tagged ? { IQC: resin } : {} });
const items = [item("ABS"), item("NYLON"), item("PA66", true), item("PP", true)];
const preset: EditorPreset = { id: "p1", name: "Resin Test", stages: ["IQC"], categories: ["RM_RESIN"], sampling: { how: "fixed", pieces: 5 }, needsCoa: true, draft: false, itemIds: ["PA66", "PP"], checks: [{ key: "m", label: "Moisture", type: "measure", max: 1, unit: "%" }] };
const chosen = () => within(screen.getByRole("list", { name: "Chosen items" })).getAllByRole("listitem").map((c) => c.querySelector("b")!.textContent);

describe("editing a QC preset", () => {
  it("shows every item that follows it under the search, and in the summary", () => {
    render(<PresetEditor preset={preset} items={items} others={[]} defaults={[]} action={vi.fn()} draftAction={vi.fn()} removeAction={vi.fn()} back="/masters/presets" />);
    expect(chosen()).toEqual(["PA66", "PP"]);
    expect(screen.queryByRole("listbox")).toBeNull();
    const summary = screen.getByRole("region", { name: "Summary" });
    for (const t of ["In use", "IQC", "5 pieces a lot", "Moisture", "Mandatory COAYes", "Tagged to 2 items"]) expect(summary.textContent).toContain(t);

    const box = screen.getByRole("combobox", { name: "Add items" });
    fireEvent.click(box);
    expect(within(screen.getByRole("listbox", { name: "Items to add" })).getAllByRole("option")).toHaveLength(2); // only the ones not chosen yet
    fireEvent.change(box, { target: { value: "nyl" } });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(chosen()).toEqual(["NYLON", "PA66", "PP"]);
    expect(within(summary).getByRole("list", { name: "Items that follow it" }).children).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Take off PP" }));
    expect(chosen()).toEqual(["NYLON", "PA66"]);
  });

  it("keeps IQC on its own, and asks for the part type only there", () => {
    render(<PresetEditor preset={preset} items={items} others={[]} defaults={[]} action={vi.fn()} draftAction={vi.fn()} removeAction={vi.fn()} back="/masters/presets" />);
    const stage = screen.getByRole("button", { name: /^Stage/ });
    expect(screen.getByRole("group", { name: "Part Type" })).toBeTruthy();
    fireEvent.click(stage);
    for (const s of ["First QC", "Final QC", "PDI"]) fireEvent.click(screen.getByRole("checkbox", { name: s }));
    expect(stage.textContent).toContain("First QC, Final QC, PDI");
    expect(screen.queryByRole("group", { name: "Part Type" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "IQC" }));
    expect(stage.textContent).toMatch(/^IQC/);
    expect(screen.getByRole("group", { name: "Part Type" })).toBeTruthy();
  });

  it("asks before it removes the preset", async () => {
    const save = vi.fn(), remove = vi.fn();
    render(<PresetEditor preset={preset} items={items} others={[]} defaults={[]} action={save} draftAction={vi.fn()} removeAction={remove} back="/masters/presets" />);
    fireEvent.click(screen.getByRole("button", { name: "Remove this preset" }));
    expect(screen.getByRole("status").textContent).toContain("2 items go back");
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(screen.getByRole("button", { name: "Save preset" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove this preset" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove it" }));
    await vi.waitFor(() => expect(remove).toHaveBeenCalled());
    expect(remove.mock.calls[0][0].get("id")).toBe("p1");
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps Save off while something is missing, and says what when it is pressed", async () => {
    const save = vi.fn();
    render(<PresetEditor preset={{ ...preset, name: "", checks: [] }} items={items} others={[]} defaults={[]} action={save} draftAction={vi.fn()} removeAction={vi.fn()} back="/masters/presets" />);
    const button = screen.getByRole("button", { name: "Save preset" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByText(/Not ready to save/)).toBeNull();
    fireEvent.click(button);
    expect(screen.getByText("Not ready to save. Give the preset a name. Add at least one check.")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("copies the checks of another preset, and leaves out the ones it has", () => {
    const others = [{ id: "o", name: "Masterbatch", stages: ["IQC" as const], checks: [{ key: "a", label: "moisture", type: "ok" as const }, { key: "b", label: "Colour", type: "ok" as const }] }];
    render(<PresetEditor preset={preset} items={items} others={others} defaults={[]} action={vi.fn()} draftAction={vi.fn()} removeAction={vi.fn()} back="/masters/presets" />);
    fireEvent.click(screen.getByRole("combobox", { name: "Copy checks from another preset" }));
    fireEvent.click(screen.getByRole("option", { name: /Masterbatch/ }));
    expect(screen.getAllByLabelText(/^Name of check/).map((i) => (i as HTMLInputElement).value)).toEqual(["Moisture", "Colour"]);
    const how = screen.getByRole("combobox", { name: /^How much to check/ });
    fireEvent.click(how);
    expect(document.activeElement?.hasAttribute("cmdk-root")).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(how.textContent).toBe("Every piece");
  });
});

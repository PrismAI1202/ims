// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ItemSetup, type ItemDefaults, type PresetChoice } from "./item-setup";

const nothing = async () => undefined;
const presets: PresetChoice[] = [
  { id: "p1", name: "Resin, natural PP", stages: ["IQC"], categories: ["RM_RESIN"], draft: false, sample: "5 pieces a lot", checks: ["MFI"] },
  { id: "p2", name: "Clips", stages: ["FIRST_QC"], categories: ["FG"], draft: false, sample: "AQL 1.0, level II", checks: ["Weight", "Colour"] },
];
const show = (d?: ItemDefaults, more: Partial<React.ComponentProps<typeof ItemSetup>> = {}) => {
  const { container } = render(<ItemSetup d={d} have={null} suppliers={[{ id: "s1", label: "Haldia" }]} prices={[{ id: "s1", price: "90" }]} presets={presets} action={nothing} draftAction={nothing} back="/masters" here="/masters/items/x" canDraft {...more} />);
  return () => Object.fromEntries(new FormData(container.querySelector("form")!).entries());
};
const NAMES: Record<string, string> = { RM_RESIN: "Resin", RM_MASTERBATCH: "Masterbatch", BOP: "Bought-out part / insert", PACKAGING: "Packaging", FG: "Finished good", REGRIND: "Regrind", CONSUMABLE: "Consumable" };
const kind = (c: string) => screen.getByRole("radio", { name: new RegExp(`${NAMES[c].replace("/", "\\/")}$`) });
const pick = (c: string) => userEvent.click(kind(c));

describe("item set-up by kind", () => {
  it("asks for the kind first and can't be saved before it", () => {
    const posted = show();
    expect(posted()).toEqual({ back: "/masters", category: "" });
    expect(screen.getByRole("button", { name: "Save item" })).toBeDisabled();
    expect(screen.getByText("Choose what kind of item it is.")).toBeVisible();
  });
  it("shows and posts only what the kind needs", async () => {
    const posted = show();
    await pick("RM_RESIN");
    expect(Object.keys(posted())).toEqual(expect.arrayContaining(["polymerGrade", "maxRegrindPct", "supplierId", "preset_IQC"]));
    expect(posted()).toMatchObject({ uom: "KG", category: "RM_RESIN" });
    expect(posted()).not.toHaveProperty("unitPrice");
    await pick("FG");
    expect(posted()).toMatchObject({ uom: "NOS", unitPrice: "", preset_FIRST_QC: "", preset_PDI: "" });
    for (const k of ["polymerGrade", "maxRegrindPct", "supplierId", "hsnCode", "preset_IQC", "preset_FINAL_QC"]) expect(posted()).not.toHaveProperty(k);
  });
  it("offers COA on every kind, never required, and shelf life on BOP", async () => {
    const posted = show();
    for (const c of Object.keys(NAMES)) {
      await pick(c);
      expect(screen.getByLabelText(/COA/)).toBeEnabled();
      expect(screen.getByLabelText(/COA/)).not.toBeRequired();
      expect(posted()).not.toHaveProperty("requiresCoa"); // not ticked
    }
    await pick("BOP");
    expect(posted()).toMatchObject({ shelfLifeDays: "" });
    expect(screen.getByLabelText(/Shelf life/)).not.toBeRequired();
  });
  it("keeps what was typed when the kind is switched and switched back", async () => {
    const posted = show();
    await pick("RM_RESIN");
    await userEvent.type(screen.getByLabelText("Make of material"), "ABS");
    await pick("BOP");
    expect(posted()).not.toHaveProperty("polymerGrade");
    await pick("RM_RESIN");
    expect(posted()).toMatchObject({ polymerGrade: "ABS" });
  });
  it("does not offer the dropped kinds, but keeps the one an item already has", () => {
    const posted = show({ category: "RM_FILLER" });
    expect(screen.getByRole("radio", { name: /Filler/ })).toBeChecked();
    expect(screen.queryByRole("radio", { name: /Additive/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: /Returnable/ })).toBeNull();
    expect(posted()).toMatchObject({ category: "RM_FILLER" });
  });
  it("loses nothing an item already has when it is saved", () => {
    const posted = show({ category: "FG", uom: "NOS", hsnCode: "39269099", polymerGrade: "PP", shelfLifeDays: 90, maxRegrindPct: 0, stockTracked: true, requiresCoa: true });
    expect(posted()).toMatchObject({ hsnCode: "39269099", polymerGrade: "PP", shelfLifeDays: "90", maxRegrindPct: "0", stockTracked: "on", requiresCoa: "on" });
  });
});

describe("quality checks and levels", () => {
  it("offers only presets of the check and the kind, and shows what is in the one picked", async () => {
    const posted = show({ id: "i1", code: "FG-1", name: "Clip", category: "FG" }, { assembled: true });
    expect(screen.getByLabelText("Final QC preset")).toBeVisible();
    const first = screen.getByLabelText("First QC preset");
    expect(Array.from((first as HTMLSelectElement).options).map((o) => o.value)).toEqual(["", "p2"]);
    await userEvent.selectOptions(first, "p2");
    expect(screen.getByText(/Weight, Colour/)).toBeVisible();
    expect(posted()).toMatchObject({ preset_FIRST_QC: "p2", preset_FINAL_QC: "" });
  });
  it("says what isn't set yet, and stops levels that don't fit together", async () => {
    show({ code: "RM-1", name: "PP", category: "RM_RESIN" }, { prices: [] });
    expect(screen.getByText(/Not set yet: how much to keep in stock, where it comes from, quality checks/)).toBeVisible();
    await userEvent.clear(screen.getByLabelText("Minimum"));
    await userEvent.type(screen.getByLabelText("Minimum"), "50");
    expect(screen.getByText("The reorder point must be at least the minimum.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save item" })).toBeDisabled();
  });
});

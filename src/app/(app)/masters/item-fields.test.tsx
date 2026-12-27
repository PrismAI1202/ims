// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ItemFields } from "./item-fields";

const show = (d?: React.ComponentProps<typeof ItemFields>["d"]) => {
  const { container } = render(<form><ItemFields d={d} suppliers={<input name="supplierId" defaultValue="s1" />} submit={<button>Save</button>} /></form>);
  return () => Object.fromEntries(new FormData(container.querySelector("form")!).entries());
};
const pick = (c: string) => userEvent.selectOptions(screen.getByLabelText("Category"), c);

describe("item form by category", () => {
  it("asks for the category first and nothing else", () => {
    const posted = show();
    expect(posted()).toEqual({ category: "" });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
  it("shows and posts only what the category needs", async () => {
    const posted = show();
    await pick("RM_RESIN");
    expect(Object.keys(posted())).toEqual(expect.arrayContaining(["polymerGrade", "maxRegrindPct", "supplierId"]));
    expect(posted()).toMatchObject({ uom: "KG" });
    expect(posted()).not.toHaveProperty("unitPrice");
    await pick("FG");
    expect(posted()).toMatchObject({ uom: "NOS", unitPrice: "" });
    for (const k of ["polymerGrade", "maxRegrindPct", "supplierId", "hsnCode"]) expect(posted()).not.toHaveProperty(k);
  });
  it("offers COA on every category, never required, and shelf life on BOP", async () => {
    const posted = show();
    for (const c of ["RM_RESIN", "RM_MASTERBATCH", "BOP", "PACKAGING", "FG", "REGRIND", "CONSUMABLE"]) {
      await pick(c);
      expect(screen.getByLabelText(/COA/)).toBeEnabled();
      expect(screen.getByLabelText(/COA/)).not.toBeRequired();
      expect(posted()).not.toHaveProperty("requiresCoa"); // not ticked
    }
    await pick("BOP");
    expect(posted()).toMatchObject({ shelfLifeDays: "" });
    expect(screen.getByLabelText(/Shelf life/)).not.toBeRequired();
  });
  it("keeps what was typed when the category is switched and switched back", async () => {
    const posted = show();
    await pick("RM_RESIN");
    await userEvent.type(screen.getByLabelText("Make of material"), "ABS");
    await pick("BOP");
    expect(posted()).not.toHaveProperty("polymerGrade");
    await pick("RM_RESIN");
    expect(posted()).toMatchObject({ polymerGrade: "ABS" });
  });
  it("does not offer the dropped categories, but keeps the one an item already has", () => {
    show({ category: "RM_FILLER" });
    const offered = screen.getAllByRole("option").map((o) => (o as HTMLOptionElement).value);
    expect(offered).toContain("RM_FILLER");
    expect(offered).not.toContain("RM_ADDITIVE");
    expect(offered).not.toContain("RETURNABLE");
    expect(screen.getByLabelText("Category")).toHaveValue("RM_FILLER");
  });
  it("loses nothing an item already has when it is saved", () => {
    const posted = show({ category: "FG", uom: "NOS", hsnCode: "39269099", polymerGrade: "PP", shelfLifeDays: 90, maxRegrindPct: 0, stockTracked: true, requiresCoa: true });
    expect(posted()).toMatchObject({ hsnCode: "39269099", polymerGrade: "PP", shelfLifeDays: "90", maxRegrindPct: "0", stockTracked: "on", requiresCoa: "on" });
  });
});

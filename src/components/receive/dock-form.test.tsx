// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DockForm, type DockLine } from "./dock-form";

afterEach(cleanup);
const line: DockLine = {
  id: "g1", code: "RM-PP", uom: "KG", packSize: 25, pending: 100, dcQty: 100, needsCoa: false, hasCoa: true, was: { counted: null, lotNo: "H-1", make: "", packs: null, remarks: "" },
  preset: { id: "p", name: "Resin", version: "1", sampling: { how: "fixed", pieces: 3 } }, checks: [{ key: "dry", label: "Moisture", type: "measure", max: 2, unit: "%", holdsPart: true }],
};
const show = (last = true) => render(<DockForm line={line} action={vi.fn()} last={last} />);
const save = () => screen.getByRole("button", { name: /Sign off IQC|Save, check the next/ }) as HTMLButtonElement;
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choose = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));

describe("checking a lot at the dock", () => {
  it("can be saved once it is counted, checked and decided", () => {
    show();
    expect(save().disabled).toBe(true);
    type(/^Counted/, "98");
    expect(screen.getByText(/2 KG less than the challan says/)).toBeTruthy();
    type("Moisture, measured", "1");
    choose(/^Accept\s*All/);
    expect(save().disabled).toBe(false);
  });
  it("sends back what failed when a check holds the part", () => {
    show();
    type(/^Counted/, "100");
    type("Moisture, measured", "3");
    expect(screen.queryByRole("radio", { name: /^Accept\s*All/ })).toBeNull();
    choose(/^Accept a part/);
    expect(save().disabled).toBe(true);
    type(/^Goes back to the supplier/, "25");
    expect(save().disabled).toBe(false);
    expect(screen.getByText(/75 KG accepted, 25 KG rejected/)).toBeTruthy();
  });
  it("asks why it is rejected when every check is fine", () => {
    show(false);
    type(/^Counted/, "100");
    type("Moisture, measured", "1");
    choose(/^Reject/);
    expect(save().disabled).toBe(true);
    type(/^Reason, for the debit note/, "Wrong grade");
    expect(save().disabled).toBe(false);
  });
});

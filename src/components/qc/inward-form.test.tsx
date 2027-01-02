// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InwardForm } from "./inward-form";

afterEach(cleanup);
const show = (canReturn = true) => render(
  <InwardForm action={vi.fn()} lotId="l1" qty={100} uom="KG" was={{}} hasCoa needsCoa={false} canReturn={canReturn}
    preset={{ id: "p", name: "Resin", version: "1", sample: "Check 5 samples", checks: [{ key: "dry", label: "Moisture", type: "measure", max: 2, unit: "%", holdsPart: true }] }} />,
);
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("IQC with a check that holds the part", () => {
  it("asks how much failed before the rest can pass", () => {
    show();
    const moisture = screen.getByLabelText("Moisture, measured");
    fireEvent.change(moisture, { target: { value: "1" } });
    expect(screen.queryByLabelText(/Quantity that failed/)).toBeNull();
    expect(button("Approve").disabled).toBe(false);

    fireEvent.change(moisture, { target: { value: "3" } });
    expect(button("Approve the rest").disabled).toBe(true);
    expect(button("Reject all, return to supplier").disabled).toBe(false);
    const failed = screen.getByLabelText(/Quantity that failed/);
    for (const [typed, off] of [["100", true], ["120", true], ["25", false]] as const) {
      fireEvent.change(failed, { target: { value: typed } });
      expect(button("Approve the rest").disabled).toBe(off);
    }
    expect(screen.getByText(/goes back to the supplier/).textContent).toContain("The other 75 KG can pass");
  });
  it("says it is scrapped when no supplier sent it", () => {
    show(false);
    fireEvent.change(screen.getByLabelText("Moisture, measured"), { target: { value: "3" } });
    expect(screen.getByText(/It is scrapped/)).toBeTruthy();
  });
});

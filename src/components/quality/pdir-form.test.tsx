// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PdirForm } from "./pdir-form";

describe("PdirForm", () => {
  it("needs every answer, and says what the button will do", async () => {
    const action = vi.fn();
    render(<PdirForm id="r1" qty={500} action={action} />);
    expect(screen.getByRole("button", { name: "Answer every check" })).toBeDisabled();
    screen.getAllByRole("radio", { name: "OK" }).forEach((r) => fireEvent.click(r));
    expect(screen.getByRole("button", { name: "Pass this lot" })).toBeEnabled();
    fireEvent.click(screen.getAllByRole("radio", { name: "Not OK" })[1]);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Parts checked" }), { target: { value: "20" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Sizes measured" }), { target: { value: "42.1" } });
    fireEvent.change(screen.getByRole("textbox", { name: "What is wrong?" }), { target: { value: "Scratches" } });
    fireEvent.click(screen.getByRole("button", { name: "Fail and put on hold" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    const f = action.mock.calls[0][0] as FormData;
    expect([f.get("id"), f.get("sampleQty"), f.get("size"), f.get("look"), f.get("remarks")]).toEqual(["r1", "20", "ok", "bad", "Scratches"]);
  });
});

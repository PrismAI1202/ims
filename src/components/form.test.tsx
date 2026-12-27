// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Form } from "./form";
import { DatePicker } from "./ui/date-picker";
import { Select } from "./ui/select";

const STORES = [{ value: "RM", label: "RM store" }, { value: "FG", label: "FG store" }];

describe("Form with the new pickers", () => {
  it("stops an empty required Select before sending, names it and takes the user to it", async () => {
    const action = vi.fn();
    render(<Form action={action}><Select name="store" label="Move to store" options={STORES} required /><button type="submit">Save</button></Form>);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(action).not.toHaveBeenCalled();
    const trigger = screen.getByRole("combobox", { name: /Move to store/ });
    expect(trigger).toHaveAttribute("data-invalid", "true");
    expect(trigger).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Move to store");
    expect(document.activeElement).toBe(trigger);
  });
  it("stops an empty required DatePicker too", async () => {
    const action = vi.fn();
    render(<Form action={action}><DatePicker name="day" label="Received on" placeholder="Pick" required /><button type="submit">Save</button></Form>);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Received on");
  });
});

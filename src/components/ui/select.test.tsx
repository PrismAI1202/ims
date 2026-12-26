// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Select } from "./select";

const STORES = [
  { value: "RM", label: "RM store", hint: "14 bins" },
  { value: "REGRIND", label: "Regrind store" },
  { value: "FG", label: "FG store and a very long name that must not push the page sideways on a phone" },
];
const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);
afterEach(() => { (globalThis as { __IS_PHONE?: boolean }).__IS_PHONE = false; });

describe.each([["laptop", false], ["phone", true]])("Select on %s", (_, phone) => {
  it("posts the picked value", async () => {
    (globalThis as { __IS_PHONE?: boolean }).__IS_PHONE = phone;
    render(<form data-testid="f"><Select name="store" label="Move to store" placeholder="Pick a store" options={STORES} /></form>);
    await userEvent.click(screen.getByRole("combobox", { name: /Move to store/ }));
    await userEvent.click(await screen.findByRole("option", { name: /Regrind store/ }));
    expect(data().get("store")).toBe("REGRIND");
    // jsdom never fires vaul's close-animation end, so the page stays aria-hidden after a phone pick: include hidden nodes.
    expect(screen.getByRole("combobox", { hidden: true })).toHaveTextContent("Regrind store");
  });
});

describe("Select", () => {
  it("posts a pre-filled value untouched", () => {
    render(<form data-testid="f"><Select name="store" label="Store" options={STORES} defaultValue="FG" /></form>);
    expect(data().get("store")).toBe("FG");
  });
  it("turns red when the form marks its hidden input invalid", async () => {
    render(<form data-testid="f"><Select name="store" label="Store" options={STORES} /></form>);
    const hidden = document.querySelector('input[name="store"]')!;
    await act(async () => { hidden.setAttribute("aria-invalid", "true"); });
    expect(screen.getByRole("combobox")).toHaveAttribute("data-invalid", "true");
  });
  it("keeps a long label from widening the trigger", async () => {
    render(<form data-testid="f"><Select name="store" label="Store" options={STORES} defaultValue="FG" /></form>);
    expect(screen.getByRole("combobox").querySelector("span")).toHaveClass("truncate");
  });
  it("opens on the current value, says which it is, and Enter keeps it", async () => {
    render(<form data-testid="f"><Select name="store" label="Store" options={STORES} defaultValue="REGRIND" /></form>);
    await userEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: /Regrind store.*current/ })).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(data().get("store")).toBe("REGRIND");
  });
});

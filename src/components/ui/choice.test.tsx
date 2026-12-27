// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Checkbox, OptionCards, RadioGroup, Switch } from "./choice";

const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);

describe("choice controls post real form values", () => {
  it("Checkbox: the whole row toggles it", async () => {
    render(<form data-testid="f"><Checkbox name="sealed" label="Bags sealed and dry" /></form>);
    expect(data().get("sealed")).toBeNull();
    await userEvent.click(screen.getByText("Bags sealed and dry"));
    expect(data().get("sealed")).toBe("on");
  });
  it("RadioGroup keeps a pre-filled value when untouched", () => {
    render(<form data-testid="f"><RadioGroup name="shift" label="Shift" defaultValue="B" options={[{ value: "A", label: "A" }, { value: "B", label: "B" }]} /></form>);
    expect(data().get("shift")).toBe("B");
  });
  it("Switch posts on when on", async () => {
    render(<form data-testid="f"><Switch name="print" label="Print label after saving" defaultChecked /></form>);
    expect(data().get("print")).toBe("on");
    await userEvent.click(screen.getByRole("switch"));
    expect(data().get("print")).toBeNull();
  });
  it("OptionCards: one choice, posted by value, word always visible", async () => {
    render(<form data-testid="f"><OptionCards name="result" label="QC result" options={[
      { value: "ACCEPT", label: "Accept", tone: "ok" }, { value: "RETURN", label: "Return", tone: "danger" }]} /></form>);
    await userEvent.click(screen.getByText("Return"));
    expect(data().get("result")).toBe("RETURN");
    expect(screen.getByText("Accept")).toBeVisible();
  });
});

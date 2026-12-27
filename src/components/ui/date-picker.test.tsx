// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { addDays, DatePicker, formatDate, ShiftPicker, todayIso } from "./date-picker";

const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);

describe("dates", () => {
  it("formats the factory way", () => { expect(formatDate("2026-12-12")).toBe("12 Dec 2026"); });
  it("adds days across a month end", () => { expect(addDays("2026-12-31", 1)).toBe("2027-01-01"); });
});

describe("DatePicker", () => {
  it("posts yyyy-mm-dd from a quick chip", async () => {
    render(<form data-testid="f"><DatePicker name="day" label="Received on" placeholder="Pick a day" quick={[{ label: "Yesterday", days: -1 }]} /></form>);
    await userEvent.click(screen.getByRole("button", { name: /Received on/ }));
    await userEvent.click(screen.getByRole("button", { name: "Yesterday" }));
    expect(data().get("day")).toBe(addDays(todayIso(), -1));
  });
  it("posts a pre-filled value and shows it in words", () => {
    render(<form data-testid="f"><DatePicker name="day" label="Received on" placeholder="Pick" defaultValue="2026-12-12" /></form>);
    expect(data().get("day")).toBe("2026-12-12");
    expect(screen.getByRole("button", { name: /Received on/ })).toHaveTextContent("12 Dec 2026");
  });
  it("picks a day from the month grid", async () => {
    render(<form data-testid="f"><DatePicker name="day" label="Received on" placeholder="Pick" defaultValue="2026-12-12" /></form>);
    await userEvent.click(screen.getByRole("button", { name: /Received on/ }));
    await userEvent.click(screen.getByRole("button", { name: "3 Dec 2026" }));
    expect(data().get("day")).toBe("2026-12-03");
  });
});

describe("ShiftPicker", () => {
  it("posts the shift", async () => {
    render(<form data-testid="f"><ShiftPicker name="shift" label="Shift" shifts={[
      { value: "A", label: "A", hint: "6 am – 2 pm" }, { value: "B", label: "B", hint: "2 pm – 10 pm" }]} /></form>);
    await userEvent.click(screen.getByRole("radio", { name: /B/ }));
    expect(data().get("shift")).toBe("B");
  });
});

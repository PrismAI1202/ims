// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Field, Input, InputGroup, Stepper } from "./field";

describe("Field", () => {
  it("ties the label to the input and shows the error as an alert", () => {
    render(<Field label="Quantity received" required error="Too much" htmlFor="q"><Input id="q" name="qty" /></Field>);
    expect(screen.getByLabelText(/Quantity received/)).toHaveAttribute("name", "qty");
    expect(screen.getByRole("alert")).toHaveTextContent("Too much");
  });
  it("shows the unit next to the input", () => {
    render(<InputGroup suffix="kg"><Input name="qty" aria-label="Qty" /></InputGroup>);
    expect(screen.getByText("kg")).toBeInTheDocument();
  });
});

describe("Stepper", () => {
  it("posts its value and respects min and max", () => {
    render(<form data-testid="f"><Stepper name="bags" defaultValue={1} min={0} max={2} labels={{ less: "Less", more: "More" }} /></form>);
    const form = screen.getByTestId("f") as HTMLFormElement;
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(new FormData(form).get("bags")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Less" }));
    fireEvent.click(screen.getByRole("button", { name: "Less" }));
    fireEvent.click(screen.getByRole("button", { name: "Less" }));
    expect(new FormData(form).get("bags")).toBe("0");
  });
  it("names its number field so screen readers say what is being counted", () => {
    render(<Stepper name="good" label="Good pieces" defaultValue={4} />);
    expect(screen.getByRole("textbox", { name: "Good pieces" })).toHaveValue("4");
  });
});

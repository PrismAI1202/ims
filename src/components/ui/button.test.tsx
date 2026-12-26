// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button, buttonClass } from "./button";

describe("Button", () => {
  it("is type=button unless told otherwise, so it never submits a form by accident", () => {
    render(<Button>Save draft</Button>);
    expect(screen.getByRole("button", { name: "Save draft" })).toHaveAttribute("type", "button");
  });
  it("while loading keeps its label for screen readers and is disabled", () => {
    render(<Button loading loadingLabel="Saving…">Accept lot</Button>);
    const b = screen.getByRole("button");
    expect(b).toBeDisabled();
    expect(b).toHaveTextContent("Saving…");
  });
  it("primary uses the primary token, phone and laptop heights", () => {
    expect(buttonClass({ variant: "primary" })).toMatch(/bg-primary/);
    expect(buttonClass({})).toMatch(/h-12/);
    expect(buttonClass({})).toMatch(/md:h-10/);
  });
});

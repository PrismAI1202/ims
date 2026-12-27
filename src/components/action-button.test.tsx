// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActionButton, actionButton, type ActionLevel } from "./action-button";

describe("ActionButton", () => {
  it("is a plain button, so it never sends a form by accident", () => {
    render(<ActionButton level="soft">Check recall</ActionButton>);
    expect(screen.getByRole("button", { name: "Check recall" })).toHaveAttribute("type", "button");
  });
  it("can't be pressed while busy, and says what it is doing", () => {
    render(<ActionButton level="main" busy busyLabel="Opening…">Export report</ActionButton>);
    const b = screen.getByRole("button", { name: "Opening…" });
    expect(b).toBeDisabled(); expect(b).toHaveAttribute("aria-busy", "true");
  });
  it("gives each level its own look", () => {
    const looks = (["main", "soft", "text", "risk"] satisfies ActionLevel[]).map((l) => actionButton(l));
    expect(new Set(looks).size).toBe(4);
  });
});

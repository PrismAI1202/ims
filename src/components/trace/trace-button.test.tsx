// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TraceButton, traceButton, type TraceButtonLevel } from "./trace-button";

describe("TraceButton", () => {
  it("is a plain button, so it never sends a form by accident", () => {
    render(<TraceButton level="soft">Check recall</TraceButton>);
    expect(screen.getByRole("button", { name: "Check recall" })).toHaveAttribute("type", "button");
  });
  it("can't be pressed while busy, and says what it is doing", () => {
    render(<TraceButton level="main" busy busyLabel="Opening…">Export report</TraceButton>);
    const b = screen.getByRole("button", { name: "Opening…" });
    expect(b).toBeDisabled(); expect(b).toHaveAttribute("aria-busy", "true");
  });
  it("gives each level its own look", () => {
    const looks = (["main", "soft", "text", "risk"] satisfies TraceButtonLevel[]).map((l) => traceButton(l));
    expect(new Set(looks).size).toBe(4);
  });
});

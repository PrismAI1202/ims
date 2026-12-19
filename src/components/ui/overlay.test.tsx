// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Dialog, Drawer } from "./overlay";

describe("overlays", () => {
  it("Dialog shows its question and actions", () => {
    render(<Dialog open onOpenChange={() => {}} title="Reject 500 pcs?" description="They go to the reject area." actions={<button>Reject 500</button>} />);
    expect(screen.getByRole("dialog", { name: "Reject 500 pcs?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject 500" })).toBeInTheDocument();
  });
  it("Drawer closes with its close button", async () => {
    const onOpenChange = vi.fn();
    render(<Drawer open onOpenChange={onOpenChange} overline="Machine" title="M-07 · 250T">Body</Drawer>);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

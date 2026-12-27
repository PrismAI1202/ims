// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentToasts, dismissToast, toast } from "@/lib/toast";
import { Toaster } from "./toaster";

let search = "";
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search) }));

const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("toaster", () => {
  beforeEach(() => { vi.useFakeTimers(); search = ""; window.history.replaceState(null, "", "/"); });
  afterEach(() => { act(() => currentToasts().forEach((t) => dismissToast(t.id))); vi.useRealTimers(); });

  it("shows what was done for 3 seconds", () => {
    render(<Toaster />);
    act(() => toast("Planned: 5,000 of PRD-A01 on M-2."));
    wait(2900);
    expect(screen.getByRole("status")).toHaveTextContent("Planned: 5,000 of PRD-A01 on M-2.");
    wait(200);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
  it("shows an action's message from the address once, and keeps the rest of the address", () => {
    search = "?tab=moulds&ok=Mould+MD-001+saved.";
    window.history.replaceState(null, "", `/maintenance${search}`);
    const { rerender } = render(<Toaster />);
    rerender(<Toaster />);
    expect(screen.getAllByText("Mould MD-001 saved.")).toHaveLength(1);
    expect(window.location.pathname + window.location.search).toBe("/maintenance?tab=moulds");
  });
  it("stays while the pointer is on it, and closes with its button", () => {
    render(<Toaster />);
    act(() => toast("Saved."));
    fireEvent.pointerEnter(screen.getByText("Saved.").parentElement!);
    wait(10_000);
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close message" }));
    expect(screen.queryByText("Saved.")).toBeNull();
  });
  it("keeps the last four", () => {
    render(<Toaster />);
    act(() => { for (let i = 1; i <= 6; i++) toast(`Job ${i}`); });
    expect(currentToasts().map((t) => t.text)).toEqual(["Job 3", "Job 4", "Job 5", "Job 6"]);
  });
});

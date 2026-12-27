// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Alert, StatusBadge, Toast } from "./status";

describe("status", () => {
  it("a badge always has its word and an icon", () => {
    const { container } = render(<StatusBadge tone="danger">Rejected</StatusBadge>);
    expect(screen.getByText("Rejected")).toBeInTheDocument();
    expect(container.querySelector("svg")).not.toBeNull();
  });
  it("a danger alert is announced", () => {
    render(<Alert tone="danger" title="This lot is already issued">Scan another lot.</Alert>);
    expect(screen.getByRole("alert")).toHaveTextContent("This lot is already issued");
  });
  it("a toast goes away by itself", () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(<Toast message="Moved 1,500 kg" onDone={onDone} />);
    expect(screen.getByRole("status")).toHaveTextContent("Moved 1,500 kg");
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onDone).toHaveBeenCalled();
    vi.useRealTimers();
  });
});

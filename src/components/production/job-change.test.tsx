// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { JobChange } from "./job-change";

const show = (o: Partial<React.ComponentProps<typeof JobChange>> = {}) => {
  const change = vi.fn(), notDone = vi.fn();
  render(<JobChange job="j1" range="today" machines={[{ id: "m1", label: "M-1", small: false }, { id: "m2", label: "M-2", small: false }]} machineId="m1" start="2026-12-27T18:15" qty={600} made={0} canDrop change={change} notDone={notDone} {...o} />);
  return { change, notDone };
};
const posted = (a: ReturnType<typeof vi.fn>) => Object.fromEntries(a.mock.calls[0][0] as FormData);

describe("JobChange", () => {
  it("offers what the reason calls for, and still posts the rest as it was", async () => {
    const { change } = show();
    expect(screen.queryByRole("button", { name: "Save change" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Machine down" }));
    expect(screen.queryByLabelText("Quantity")).toBeNull();
    fireEvent.change(screen.getByLabelText("Machine"), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save change" }));
    await vi.waitFor(() => expect(change).toHaveBeenCalled());
    expect(posted(change)).toMatchObject({ job: "j1", machineId: "m2", start: "2026-12-27T18:15", qty: "600", reason: "Machine down" });
  });
  it("can call the job off for the same reason", async () => {
    const { change, notDone } = show();
    fireEvent.click(screen.getByRole("radio", { name: "Mould problem" }));
    fireEvent.click(screen.getByRole("radio", { name: "Don't run it" }));
    fireEvent.change(screen.getByLabelText("Details (optional)"), { target: { value: "core pin broken" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark not done" }));
    await vi.waitFor(() => expect(notDone).toHaveBeenCalled());
    expect(posted(notDone).reason).toBe("Mould problem: core pin broken");
    expect(change).not.toHaveBeenCalled();
  });
  it("only changes a job that has started", () => {
    show({ canDrop: false, made: 50, start: null });
    fireEvent.click(screen.getByRole("radio", { name: "Slow cycle" }));
    expect(screen.queryByRole("radio", { name: "Don't run it" })).toBeNull();
    expect(screen.queryByLabelText("Start")).toBeNull();
  });
});

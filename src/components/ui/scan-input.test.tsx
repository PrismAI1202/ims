// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

// The camera calls onScan from a zxing callback, outside any React event: simulate that with a timer.
vi.mock("@/components/scan-button", () => ({
  ScanButton: ({ onScan, label }: { onScan: (c: string) => void; label: string }) =>
    <button type="button" onClick={() => setTimeout(() => onScan("RM-2412-0087"), 0)}>{label}</button>,
}));

const { ScanInput } = await import("./scan");

describe("ScanInput", () => {
  it("submits the scanned number, not the old value", async () => {
    const sent: (string | null)[] = [];
    render(<form onSubmit={(e) => { e.preventDefault(); sent.push(new FormData(e.currentTarget).get("lot") as string); }}>
      <ScanInput name="lot" label="Lot" placeholder="RM-…" findLabel="Find" scanTitle="Scan lot tag" scanHint="Hold" orTypeLabel="or type" />
    </form>);
    await userEvent.click(screen.getByRole("button", { name: "Scan lot tag" }));
    await waitFor(() => expect(sent).toEqual(["RM-2412-0087"]));
  });
});

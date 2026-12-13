// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { formatINR, Money, ProgressBar } from "./data";

describe("formatINR", () => {
  it.each([
    [124500, "₹ 1,24,500.00"],
    [0, "₹ 0.00"],
    [-1200, "−₹ 1,200.00"],
    [83.456, "₹ 83.46"],
    [12345678.9, "₹ 1,23,45,678.90"],
  ])("%s → %s", (n, s) => { expect(formatINR(n)).toBe(s); });
  it("drops paise when asked", () => { expect(formatINR(124500, { decimals: 0 })).toBe("₹ 1,24,500"); });
});

describe("Money", () => {
  it("hides the amount from people without cost access", () => {
    render(<Money amount={48600} canSee={false} hiddenLabel="Hidden" />);
    expect(screen.getByText("Hidden")).toBeInTheDocument();
    expect(screen.queryByText(/48,600/)).toBeNull();
  });
  it("shows the rate with its unit", () => {
    render(<Money amount={83} unit="/ kg" canSee />);
    expect(screen.getByText("₹ 83.00")).toBeInTheDocument();
    expect(screen.getByText("/ kg")).toBeInTheDocument();
  });
});

describe("ProgressBar", () => {
  it("never draws past 100%", () => {
    render(<ProgressBar value={130} max={100} label="Output" />);
    const bar = screen.getByRole("progressbar", { name: "Output" });
    expect((bar.firstChild as HTMLElement).style.width).toBe("100%");
  });
});

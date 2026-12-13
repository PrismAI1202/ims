// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { btnCls, btnDangerCls, btnSecondaryCls, inputCls } from "./flash";
import { Badge, Card, PageHeader } from "./ui";

describe("old helpers wear the new look", () => {
  it("class helpers point at the new tokens", () => {
    expect(btnCls).toMatch(/bg-primary/);
    expect(btnSecondaryCls).toMatch(/border-border-strong/);
    expect(btnDangerCls).toMatch(/bg-danger/);
    expect(inputCls).toMatch(/border-border-strong/);
    expect(inputCls).toMatch(/mt-1/); // old callers rely on the gap under the label
  });
  it("PageHeader is no longer the dark band and keeps its slots", () => {
    render(<PageHeader eyebrow="STORES" title="Stock" subtitle="RM store" right={<button>Count</button>} />);
    const h = screen.getByRole("banner");
    expect(h.className).not.toMatch(/bg-shell/);
    expect(screen.getByRole("heading", { name: "Stock" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Count" })).toBeInTheDocument();
  });
  it("Card and Badge use surface and status tokens", () => {
    render(<Card>x</Card>);
    expect(screen.getByText("x").className).toMatch(/bg-surface/);
    render(<Badge tone="ok">Passed</Badge>);
    expect(screen.getByText("Passed").className).toMatch(/bg-ok-bg/);
  });
});

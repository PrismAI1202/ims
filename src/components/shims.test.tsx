// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { btnCls, btnDangerCls, btnSecondaryCls, inputCls } from "./flash";
import { ReasonButton } from "./notice";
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
  it("inputCls grows with its content (textareas, file inputs) instead of a fixed height", () => {
    expect(inputCls).toMatch(/(^| )h-auto( |$)/);
    expect(inputCls).toMatch(/min-h-12/);
  });
  it("a pop-up notice from an old screen stays light in dark mode (it is portaled outside <main>)", async () => {
    render(<ReasonButton why="Only the planner can release a PO">Release</ReasonButton>);
    await userEvent.click(screen.getByRole("button", { name: "Release" }));
    expect(screen.getByText("Only the planner can release a PO").closest("[data-theme]")).toHaveAttribute("data-theme", "light");
  });
});

describe("old screens fit under the new top bar", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(f) ? [p] : [];
  });
  const app = files(path.resolve(import.meta.dirname, "../app/(app)"));
  it("no full-width page bar sticks at top-0, where the 56px top bar sits", () => {
    // Headers sticky inside their own scroll box (table th) are fine; full-bleed (-mx-4) page bars are not.
    expect(app.filter((f) => /sticky top-0 z-\d+ -mx-4/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it("full-height pages leave room for the top bar", () => {
    expect(app.filter((f) => readFileSync(f, "utf8").includes("100dvh-4rem"))).toEqual([]);
  });
});

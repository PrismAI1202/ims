// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Chips, PageHeader, Steps, Tabs } from "./nav";

describe("nav", () => {
  it("PageHeader: breadcrumb and a back link to the parent", () => {
    render(<PageHeader crumbs={[{ href: "/stock", label: "Stock" }, { href: "/stock?store=RM", label: "RM store" }]} title="Bin A-03" backLabel="Back to" />);
    expect(screen.getByRole("heading", { level: 1, name: "Bin A-03" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to RM store" })).toHaveAttribute("href", "/stock?store=RM");
  });
  it("Tabs mark the current one for screen readers, not by colour only", () => {
    render(<Tabs variant="segmented" label="Lists" items={[{ href: "?t=todo", label: "To do", active: true, count: 6 }, { href: "?t=done", label: "Done", active: false }]} />);
    expect(screen.getByRole("link", { name: /To do/ })).toHaveAttribute("aria-current", "page");
  });
  it("Chips mark the active filter", () => {
    render(<Chips label="Store" items={[{ href: "?s=RM", label: "RM store", active: true }]} />);
    expect(screen.getByRole("link", { name: /RM store/ })).toHaveAttribute("aria-current", "true");
  });
  it("Steps say which step is current", () => {
    render(<Steps label="Receive" steps={[{ label: "Truck", state: "done" }, { label: "Count bags", state: "now" }, { label: "Label", state: "todo" }]} />);
    expect(screen.getByText("Count bags").closest("li")).toHaveAttribute("aria-current", "step");
  });
  it("Steps can be scrolled with the keyboard when they do not fit", () => {
    render(<Steps label="Receive" steps={[{ label: "Truck", state: "now" }]} />);
    expect(screen.getByRole("navigation", { name: "Receive" })).toHaveAttribute("tabindex", "0");
  });
});

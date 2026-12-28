// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ url: new URL("http://localhost/fg?view=pack") }));
vi.mock("next/navigation", () => ({ usePathname: () => at.url.pathname, useSearchParams: () => at.url.searchParams, useRouter: () => ({}) }));
const { HelpButton } = await import("./help-panel");
const { PermissionsProvider } = await import("./permissions");
const { SortTable } = await import("./data-table");
const { Explain } = await import("./info-tip");

const go = (u: string) => { at.url = new URL(u, "http://localhost"); window.history.replaceState(null, "", u); };
beforeEach(() => go("/fg?view=stock"));

describe("Help", () => {
  it("opens on the part of the screen that is open, with this person's buttons only", () => {
    const { unmount } = render(<PermissionsProvider permissions={[]}><HelpButton /></PermissionsProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    expect(within(screen.getByRole("dialog")).getByText("Help: For stock")).toBeTruthy();
    expect(screen.queryByText("Use for a PO")).toBeNull();
    unmount();
    render(<PermissionsProvider permissions={["fg.pack"]}><HelpButton /></PermissionsProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    expect(screen.getByText("Use for a PO")).toBeTruthy();
  });
});

describe("the small i", () => {
  it("shows its text on a click, and nothing for a word nobody explained", () => {
    render(<><Explain word="Loose" /><Explain word="Zebra" /></>);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "What does Loose mean?" }));
    expect(screen.getByRole("dialog", { name: "Loose" }).textContent).toContain("Parts not in a box.");
  });
  it("sits on a table's titles without sorting it, and the column keeps its name", () => {
    const table = (second: string) => <SortTable><thead><tr><th>Product</th><th>{second}</th></tr></thead><tbody><tr><td>B</td><td>2</td></tr><tr><td>A</td><td>1</td></tr></tbody></SortTable>;
    const { rerender } = render(table("Loose"));
    const first = () => screen.getAllByRole("row")[1].textContent;
    fireEvent.click(screen.getByRole("button", { name: "What does Loose mean?" }));
    expect(first()).toBe("B2");
    fireEvent.click(screen.getByRole("columnheader", { name: "Loose", hidden: true }));
    expect(first()).toBe("A1");
    rerender(table("Oldest")); // the title changes under it
    expect(screen.getByRole("button", { name: "What does Oldest mean?", hidden: true })).toBeTruthy();
    rerender(table("Customer"));
    expect(screen.queryByRole("button", { hidden: true, name: /What does/ })).toBeNull();
  });
});

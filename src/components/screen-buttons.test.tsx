// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SYSTEM_ROLES, resolveAccess } from "@/server/auth/permissions";
import { navFor } from "./nav-data";
import { ScreenButtons } from "./screen-buttons";

const groupsFor = (key: string) => navFor(resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!).views);

describe("ScreenButtons", () => {
  it("QA sees only the screens QA can open, each linking to its page", () => {
    render(<ScreenButtons groups={groupsFor("QA_INSPECTOR")} />);
    const nav = screen.getByRole("navigation", { name: "Your screens" });
    const links = within(nav).getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links.sort()).toEqual(["/bom", "/quality", "/receive", "/trace"]);
    expect(within(nav).queryByRole("link", { name: /Stores/ })).toBeNull();
  });
  it("shows every button in one grid, in the menu's order, without group headings", () => {
    render(<ScreenButtons groups={groupsFor("STORE_INCHARGE")} />);
    const nav = screen.getByRole("navigation", { name: "Your screens" });
    expect(within(nav).getAllByRole("list")).toHaveLength(1);
    expect(within(nav).queryByRole("heading")).toBeNull();
    expect(within(nav).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/orders", "/partners", "/mrp", "/receive", "/issue-desk", "/stock", "/trace"]);
  });
  it("renders nothing when the role has no screens", () => {
    const { container } = render(<ScreenButtons groups={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

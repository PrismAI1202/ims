// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SYSTEM_ROLES, resolveAccess } from "@/server/auth/permissions";
import { PlannerActions } from "./planner-actions";
import type { HomeUser } from "./types";

const userFor = (key: string) => ({ id: "u", name: "Test", roleName: key, ...resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!) }) as unknown as HomeUser;

describe("PlannerActions (Quick actions)", () => {
  it("gives the Planner the six key actions, in the planner's order, each linking to its screen", () => {
    render(<PlannerActions user={userFor("PLANNER")} />);
    const nav = screen.getByRole("navigation", { name: "Quick actions" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((a) => a.textContent?.trim())).toEqual([
      expect.stringContaining("New Customer PO"),
      expect.stringContaining("Materials to buy"),
      expect.stringContaining("New Supplier PO"),
      expect.stringContaining("Month Planning"),
      expect.stringContaining("Plan"),
      expect.stringContaining("Close order"),
    ]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/demand/po/new", "/mrp", "/orders/po/new", "/planning/month", "/planning", "/orders/close",
    ]);
  });

  it("marks the actions that are not built yet as coming soon", () => {
    render(<PlannerActions user={userFor("PLANNER")} />);
    const nav = screen.getByRole("navigation", { name: "Quick actions" });
    expect(within(nav).getByRole("link", { name: /Month Planning/ }).textContent).not.toMatch(/Coming soon/);
    expect(within(nav).getByRole("link", { name: /Close order/ }).textContent).toMatch(/Coming soon/);
    expect(within(nav).getByRole("link", { name: /^Materials to buy/ }).textContent).not.toMatch(/Coming soon/);
  });

  it("shows nothing to a role that can open none of these screens", () => {
    const { container } = render(<PlannerActions user={userFor("QA_INSPECTOR")} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Planner role", () => {
  it("lands on Today (KPIs, which replace Needs you), then Quick actions", () => {
    expect(resolveAccess(SYSTEM_ROLES.find((r) => r.key === "PLANNER")!).home).toEqual(["planner-kpis", "planner-actions"]);
  });
});

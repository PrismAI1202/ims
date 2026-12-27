// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SYSTEM_ROLES, resolveAccess } from "@/server/auth/permissions";
import type { LeadMachine } from "@/lib/lead-home";
import { LeadActions } from "./lead-actions";
import type { HomeUser } from "./types";

vi.mock("@/server/services/lead-home", () => ({ leadHome: vi.fn() }));
const { LeadMachinesView } = await import("./lead-machines");
const userFor = (key: string) => ({ id: "u", name: "Test", roleName: key, ...resolveAccess(SYSTEM_ROLES.find((r) => r.key === key)!) }) as unknown as HomeUser;

describe("Production lead's My work", () => {
  it("lands on Today, the machines, then Quick actions", () => {
    expect(userFor("PRODUCTION_LEAD").home).toEqual(["lead-kpis", "lead-machines", "lead-actions"]);
  });
  it("offers the six key actions, in the order a job runs", () => {
    render(<LeadActions user={userFor("PRODUCTION_LEAD")} />);
    expect(within(screen.getByRole("navigation", { name: "Quick actions" })).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/requests", "/production?open=book", "/production?open=stop", "/production?view=assembly", "/fg?tab=pack", "/maintenance",
    ]);
  });
  it("shows each machine now and next, with a way to ask for the material, and names the idle ones", () => {
    const m: LeadMachine[] = [
      { id: "1", code: "M-01", now: { id: "a", kind: "JOB", part: "Cap", po: "PO-1", end: 0, qty: 1000, booked: 200, due: 600, behind: true, notStarted: false, state: "given" }, next: { id: "b", kind: "JOB", part: "Nozzle", start: 0, setupMin: 60, qty: 500, state: "ask", short: 1 } },
      { id: "2", code: "M-02", now: null, next: null },
    ];
    render(<LeadMachinesView machines={m} planLink askLink />);
    const rows = within(screen.getByRole("list", { name: "Machines" })).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toMatch(/Behind.*all issued.*200 of 1,000 booked, 600 were due.*Next: Nozzle.*not asked.*Store is short/);
    expect(within(rows[0]).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/requests?show=all&job=a", "/requests?show=all&job=b"]);
    expect(screen.getByText("Nothing planned for 7 days: M-02")).toBeTruthy();
  });
});

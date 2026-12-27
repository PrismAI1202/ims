// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildPlannerKpis, machineLoad, type KpiInputs } from "@/lib/planner-kpis";

vi.mock("@/server/services/planner-kpis", () => ({ plannerKpis: vi.fn() }));
const { PlannerKpisView } = await import("./planner-kpis");

const machines = [
  { code: "M01", jobDays: 6, blockedDays: 0, days: 6 },
  { code: "M02", jobDays: 2, blockedDays: 1, days: 6 },
  { code: "M03", jobDays: 0, blockedDays: 0, days: 6 },
];
const inp: KpiInputs = {
  now: new Date("2026-12-16T09:00:00.000Z"), demand: [], unplannedParts: 0, shortMaterials: 2, latePos: 0,
  toBuy: { count: 0, belowMin: 0 }, machines,
};

describe("PlannerKpisView (Today)", () => {
  it("tags only the red tiles as needing the planner, first, each opening its screen", () => {
    render(<PlannerKpisView kpis={buildPlannerKpis(inp)} load={machineLoad(machines)} />);
    const today = screen.getByRole("region", { name: "Today" });
    expect(within(today).getByText("1 needs you")).toBeTruthy();
    const tiles = within(today).getAllByRole("listitem").filter((li) => li.querySelector("a[href]") && !li.closest('[aria-label="Machine load"]'));
    expect(tiles[0].textContent).toMatch(/Material short.*Needs you/);
    expect(within(today).getAllByText("Needs you")).toHaveLength(1);
    expect(tiles[0].querySelector("a")?.getAttribute("href")).toBe("/mrp?horizon=7&action=1");
  });

  it("lists every machine's load for the week, idle ones called out", () => {
    render(<PlannerKpisView kpis={buildPlannerKpis(inp)} load={machineLoad(machines)} />);
    const list = screen.getByRole("list", { name: "Machine load" });
    const rows = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows).toEqual(["M016/6 days", "M022/5 days · 1 PM/trial", "M03Idle"]);
  });
});

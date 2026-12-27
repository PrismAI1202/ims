// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MrpWorkspace, type MatTab, type PlannerRequests } from "./mrp-table";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/mrp", useSearchParams: () => new URLSearchParams() }));

const none = { value: 0, items: 0, orders: 0 }, act = async () => ({ error: "", fields: [] }) as never;
const show = (planner: PlannerRequests | null, initialTab: MatTab) => render(
  <MrpWorkspace planner={planner} rows={[]} requests={[]} asks={[]} takeBack={act} consumables={[]} money={{ sent: none, waiting: none }} horizonDays={30} scrapPct={2} presets={[{ days: 30, label: "Month" }]} today="2026-12-27"
    can={{ orders: true, planning: false, quality: false, bom: false, stock: true, masters: false, approve: !!planner, order: !!planner, costs: !!planner }} initialTab={initialTab} initialType="all" action={act} headline="" download={null} notice={null} folded={false} />);
const names = () => within(screen.getAllByRole("navigation", { name: "Materials to buy" })[0]).getAllByRole("button").map((b) => b.textContent);

describe("what the planner requested, on Materials to buy", () => {
  it("comes first for whoever raises the orders, with the log under it", () => {
    show({ items: 4, list: <p>the list to order from</p>, log: <p>the log</p> }, "asked");
    expect(screen.getByRole("heading", { level: 1, name: "Requested by planner" })).toBeInTheDocument();
    expect(screen.getByText("the list to order from")).toBeInTheDocument();
    expect(names()[0]).toMatch(/^Requested by planner.*4/);
    expect(names()[1]).toMatch(/^Request log/);
    expect(names()[2]).toMatch(/^Suggested to buy/);
    fireEvent.click(within(screen.getAllByRole("navigation", { name: "Materials to buy" })[0]).getByRole("button", { name: /^Request log/ }));
    expect(screen.getByText("the log")).toBeInTheDocument();
  });
  it("is not there for the planner, who has their own requests last", () => {
    show(null, "buy");
    expect(names().some((t) => t?.startsWith("Requested by planner"))).toBe(false);
    expect(names().at(-1)).toMatch(/^Order requests/);
  });
});

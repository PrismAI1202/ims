// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HOUR } from "@/lib/plant-time";
import type { JobRow } from "@/server/services/job-materials";
import { AskBoard } from "./ask-board";

const NOW = Date.parse("2026-12-20T17:00:00Z");
const job = (id: string, startsIn: number, o: Partial<JobRow> = {}): JobRow => ({
  id, machine: `M-${id}`, start: NOW + startsIn * HOUR, end: NOW + (startsIn + 24) * HOUR, running: startsIn <= 0, qty: 1000, parts: 1000, change: 0, state: "ask",
  part: { code: `P-${id}`, name: `Part ${id}`, mould: "MD-1" }, orders: [], spare: 0, pos: [], po: "stock", stock: { pp: 500 }, before: {}, short: [], requests: [], run: `RUN-${id}`, ended: false, later: [], sentTo: null,
  lines: [{ line: { itemId: "pp", code: "RM-PP", name: "PP", category: "RM_RESIN", kind: "RESIN", uom: "KG", pct: 100, qtyPerPart: null, packSize: 25 }, need: 50, asked: 0, given: 0, ask: 50, packs: 2 }], ...o,
});
const show = (jobs: JobRow[], action = vi.fn()) => { render(<AskBoard jobs={jobs} idle={["M-9"]} now={NOW} action={action} />); return action; };

describe("AskBoard", () => {
  it("sends a suggestion's jobs, less the ones left out", async () => {
    const action = show([job("1", -3), job("2", -2), job("3", 5), job("4", 5, { state: "waiting" })]);
    fireEvent.click(screen.getByRole("button", { name: "Review and send: 2 jobs running without a request" }));
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByText("100 kg")).toBeInTheDocument();
    fireEvent.click(within(panel).getAllByRole("checkbox")[0]);
    fireEvent.click(within(panel).getByRole("button", { name: "Send 1 request to the store" }));
    await vi.waitFor(() => expect(action).toHaveBeenCalled());
    expect((action.mock.calls[0][0] as FormData).getAll("planSlotId")).toEqual(["2"]);
  });

  it("picks jobs across groups, and never one already with the store", () => {
    show([job("1", -3), job("3", 5), job("4", 5, { state: "waiting" })]);
    expect(screen.queryByRole("checkbox", { name: /M-4/ })).toBeNull();
    for (const c of screen.getAllByRole("checkbox", { name: /^Pick M-/ })) fireEvent.click(c);
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Review and send" }));
    expect(screen.getByRole("button", { name: "Send 2 requests to the store" })).toBeInTheDocument();
  });

  it("says in words what each bar on the timeline is", () => {
    show([job("3", 5, { short: [{ code: "RM-PP", name: "PP", qty: 5, uom: "KG" }] })]);
    expect(screen.getByRole("link", { name: /^M-3, Part 3, 1,000 parts, .*Material: not asked, stores short of RM-PP/ })).toHaveAttribute("href", "/requests?job=3");
  });
});

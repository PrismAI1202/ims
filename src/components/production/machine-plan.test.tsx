// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JobLine } from "@/server/services/job-run";
import { HOUR } from "@/lib/plant-time";
import { MachinePlan } from "./machine-plan";

const NOW = Date.parse("2026-12-27T06:00:00Z");
const job = (id: string, over: Partial<JobLine> = {}): JobLine => ({
  id, run: `RUN-${id}`, machineId: "m1", machine: "M-1", part: `FG-${id}`, name: "Part", mould: "MD-1", po: "CPO-1", start: NOW + HOUR, end: NOW + 2 * HOUR, setupMin: 0, qty: 10, made: 0,
  status: "waiting", note: null, closedAt: null, never: false, startedAt: null, startedBy: null, material: [], needs: null, ...over,
});
const plan = (jobs: JobLine[], asks: React.ComponentProps<typeof MachinePlan>["asks"]) => render(<MachinePlan jobs={jobs} range="today" now={NOW} base="/production" idle={[]} asks={asks} />);

describe("Start on the plan", () => {
  it("is on a job whose time has come and nobody has started, for whoever may start it", () => {
    const jobs = [job("a", { start: NOW - HOUR, status: "notStarted" }), job("b", { start: NOW - HOUR, status: "running" }), job("c")];
    const { unmount } = render(<MachinePlan jobs={jobs} range="today" now={NOW} base="/production" idle={[]} asks={{}} start={async () => ({ error: "", fields: [] }) as never} />);
    expect(screen.getAllByRole("button", { name: /^Start, / })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Start, M-1 FG-a" })).toBeInTheDocument();
    unmount();
    plan(jobs, {});
    expect(screen.queryByRole("button", { name: /^Start, / })).toBeNull();
  });
});

describe("Start asks first", () => {
  afterEach(() => vi.restoreAllMocks());
  const rm = (given: number) => [{ code: "RM-1", name: "Resin", uom: "KG", need: 50, given }];
  const show = (given: number) => render(<MachinePlan jobs={[job("a", { start: NOW - HOUR, status: "notStarted", material: rm(given) })]} range="today" now={NOW} base="/production" idle={[]} asks={{}} start={async () => ({ error: "", fields: [] }) as never} />);
  it("opens a pop-up with what was given, and starts only from there", () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    show(20);
    fireEvent.click(screen.getByRole("button", { name: "Start, M-1 FG-a" }));
    expect(screen.getByRole("dialog", { name: "Start RUN-a on M-1?" })).toHaveTextContent("RM-1 20 of 50 KG, the rest is still to come");
    expect(screen.getByRole("dialog")).toHaveTextContent("Estimated stopSun 27 Dec, 13:30 (3 h)");
    expect(screen.getByRole("button", { name: "Yes, start" })).toBeInTheDocument();
  });
  it("runs its full length from now once its planned time has passed", () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW + 5 * HOUR);
    show(20);
    fireEvent.click(screen.getByRole("button", { name: "Start, M-1 FG-a" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("That time has passed.");
    expect(screen.getByRole("dialog")).toHaveTextContent("Estimated stopSun 27 Dec, 19:30 (3 h)");
  });
  it("isn't there while the store has given nothing", () => {
    show(0);
    expect(screen.queryByRole("button", { name: /^Start, / })).toBeNull();
    expect(screen.getByRole("link", { name: "Open, M-1 FG-a" })).toBeInTheDocument();
  });
  it("takes the place of Generate MR", () => {
    render(<MachinePlan jobs={[job("a", { material: rm(50) }), job("b", { machineId: "m2", machine: "M-2", material: rm(0) })]} range="today" now={NOW} base="/production" idle={[]} asks={{ a: "more", b: "ask" }} start={async () => ({ error: "", fields: [] }) as never} />);
    expect(screen.getAllByRole("button", { name: /^Start, / })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Generate MR, M-2 FG-b" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Generate MR, M-1 FG-a" })).toBeNull();
  });
});

describe("Book production on the plan", () => {
  const show = (given: number) => plan([job("a", { start: NOW - HOUR, status: "running", material: [{ code: "RM-1", name: "Resin", uom: "KG", need: 50, given }] })], {});
  it("is offered once the store has given material, not before", () => {
    const { unmount } = show(0);
    expect(screen.queryByRole("link", { name: /^Book production/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Open, M-1 FG-a" })).toBeInTheDocument();
    unmount();
    show(20);
    expect(screen.getByRole("link", { name: "Book production, M-1 FG-a" })).toBeInTheDocument();
  });
});

describe("Generate MR on the plan", () => {
  it("is on each job with material left to ask for, and says it is with the store after that", () => {
    plan([job("a"), job("b"), job("c")], { a: "ask", b: "more", c: "waiting" });
    expect(screen.getByRole("link", { name: "Generate MR, M-1 FG-a" })).toHaveAttribute("href", "/production?mr=a");
    expect(screen.getByRole("link", { name: "Generate MR, M-1 FG-b" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /FG-c.*MR|MR.*FG-c/ })).toBeNull();
    expect(screen.getByText("MR with store")).toBeInTheDocument();
  });
  it("is not there for someone who doesn't ask for material", () => {
    plan([job("a")], {});
    expect(screen.queryByRole("link", { name: /MR/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Change, M-1 FG-a" })).toBeInTheDocument();
  });
});

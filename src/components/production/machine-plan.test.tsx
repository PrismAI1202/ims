// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { JobLine } from "@/server/services/job-run";
import { HOUR } from "@/lib/plant-time";
import { MachinePlan } from "./machine-plan";

const NOW = Date.parse("2026-12-27T06:00:00Z");
const job = (id: string, over: Partial<JobLine> = {}): JobLine => ({
  id, run: `RUN-${id}`, machineId: "m1", machine: "M-1", part: `FG-${id}`, name: "Part", mould: "MD-1", po: "CPO-1", start: NOW + HOUR, end: NOW + 2 * HOUR, setupMin: 0, qty: 10, made: 0,
  status: "waiting", note: null, closedAt: null, never: false, startedAt: null, startedBy: null, needs: null, ...over,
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

describe("Generate MR on the plan", () => {
  it("is on each job with material left to ask for, and says where the slip is after that", () => {
    plan([job("a"), job("b"), job("c")], { a: "ask", b: "more", c: "waiting" });
    expect(screen.getByRole("link", { name: "Generate MR, M-1 FG-a" })).toHaveAttribute("href", "/production?mr=a");
    expect(screen.getByRole("link", { name: "Generate MR, M-1 FG-b" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "MR slip, M-1 FG-c: Waiting for the store" })).toHaveTextContent("MR with store");
  });
  it("is not there for someone who doesn't ask for material", () => {
    plan([job("a")], {});
    expect(screen.queryByRole("link", { name: /MR/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Change, M-1 FG-a" })).toBeInTheDocument();
  });
});

// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StageList, StageOrReport, StagePanels, StagePick, type Step } from "@/components/trace-stages";
import { STAGES } from "@/lib/trace";
import { CopyCode } from "./copy-code";
import { FlowBar } from "./flow-bar";
import { MoreDetails } from "./more-details";
import { ShortMessage } from "@/components/short-message";
import { TraceStart } from "./trace-start";

const push = vi.hoisted(() => vi.fn());
const at = vi.hoisted(() => ({ search: "q=LOT-1" }));
vi.mock("next/navigation", async (real) => ({ ...(await real<object>()), useRouter: () => ({ push }), usePathname: () => "/trace", useSearchParams: () => new URLSearchParams(at.search) }));

const calls: string[] = [];
let reply: (url: string) => unknown;
beforeEach(() => {
  push.mockClear(); calls.length = 0; at.search = "q=LOT-1"; reply = () => [];
  window.history.replaceState(null, "", "/trace?q=LOT-1");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { calls.push(`${init?.method ?? "GET"} ${url}`); const body = reply(url); if (body instanceof Error) throw body; return { ok: true, json: async () => body }; }));
});

describe("the start page", () => {
  const box = () => screen.getByRole("combobox", { name: "Code to trace" });
  it("offers recent searches on a click, not on focus, and remembers a new one", async () => {
    reply = (u) => (u.endsWith("trace-recents") ? [{ type: "GRN", code: "GRN-1" }] : []);
    render(<TraceStart />);
    fireEvent.focus(box());
    expect(calls).toEqual([]);
    fireEvent.click(box());
    fireEvent.click(await screen.findByRole("option", { name: /GRN-1/ }));
    expect(push).toHaveBeenCalledWith("/trace?q=GRN-1");
    expect(calls).toContain("POST /api/v1/trace-recents");
  });
  it("narrows the suggestions to a card, and offers all codes when nothing matches", async () => {
    render(<TraceStart />);
    const card = screen.getByRole("button", { name: /A customer order/ });
    fireEvent.click(card);
    expect(card).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(box(), { target: { value: "GRN" } });
    fireEvent.click(await screen.findByRole("button", { name: "Search all codes" }));
    expect(card).toHaveAttribute("aria-pressed", "false");
    expect(calls.some((c) => c.includes("for=order"))).toBe(true);
    await waitFor(() => expect(calls.at(-1)).toBe("GET /api/v1/trace-search?q=GRN"));
  });
  it("says so when an empty box is searched, or the list can't be loaded", async () => {
    reply = () => new Error("offline");
    render(<><ShortMessage /><TraceStart /></>);
    fireEvent.click(screen.getByRole("button", { name: "Trace" }));
    expect(await screen.findByText("Type or scan a code first")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(box());
    expect(await screen.findByText("Recent searches aren't available right now.")).toBeInTheDocument();
  });
});

describe("the stages", () => {
  const steps: Step[] = STAGES.map((s, i) => ({ name: s.name, doc: `DOC-${i}`, state: i < 6 ? "done" : i === 6 ? "active" : "todo", alert: i === 5, here: i === 8 }));
  const show = () => render(<StagePick start={8}><StageList stages={steps} status="Stage 7" /><StagePanels names={steps.map((s) => s.name)}>{steps.map((s, i) => (i === 6 ? <StageOrReport key={s.name} report={<p>The report</p>} stage={<p>Panel {i}</p>} /> : <p key={s.name}>Panel {i}</p>))}</StagePanels></StagePick>);
  const open = () => document.querySelector('nav [aria-current="step"]')!.textContent;
  it("opens the searched stage, moves with the keys, and keeps the stage in the address", () => {
    show();
    expect(open()).toContain("Final QC & packing");
    fireEvent.keyDown(document.querySelector('nav [aria-current="step"]')!, { key: "ArrowUp" });
    expect(open()).toContain("WIP store");
    expect(document.activeElement).toBe(document.querySelector('nav [aria-current="step"]'));
    expect(window.location.search).toBe("?q=LOT-1&stage=7");
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(screen.getByRole("button", { name: "Next →" })).toBeDisabled();
    expect(screen.getByText("Stage 12 of 12, Proof of delivery")).toBeInTheDocument();
  });
  it("closes an open report when another stage is picked", () => {
    at.search = "q=LOT-1&stage=6&qa=r1"; window.history.replaceState(null, "", `/trace?${at.search}`);
    show();
    expect(screen.getByText("The report")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next →" }));
    expect(window.location.search).toBe("?q=LOT-1&stage=7");
    expect(screen.queryByText("The report")).toBeNull();
  });
  it("opens the searched stage of a group, else its first", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Material" }));
    expect(open()).toContain("IQC & material receipt");
    fireEvent.click(screen.getByRole("button", { name: "Ship" }));
    expect(open()).toContain("Final QC");
  });
  it("says in words what the icons mean", () => {
    show();
    expect(screen.getByRole("button", { name: /Production run.*Done, needs attention/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /First QC.*In progress/ })).toBeInTheDocument();
  });
});

describe("small parts", () => {
  it("reads the quantity bar out, and shows nothing before a run", () => {
    const { container, rerender } = render(<FlowBar parts={[{ key: "store", label: "in FG store", qty: 9400 }, { key: "rejected", label: "rejected", qty: 600 }]} />);
    expect(screen.getByRole("img", { name: "Where the parts are: 9,400 in FG store, 600 rejected" })).toBeInTheDocument();
    rerender(<FlowBar parts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("opens and closes More details", () => {
    render(<MoreDetails>Bin R1</MoreDetails>);
    const b = screen.getByRole("button", { name: "More details" });
    expect(document.getElementById(b.getAttribute("aria-controls")!)).toHaveClass("invisible");
    fireEvent.click(b);
    expect(screen.getByRole("button", { name: "Fewer details" })).toHaveAttribute("aria-expanded", "true");
  });
  it("says when a code couldn't be copied", async () => {
    document.execCommand = vi.fn(() => false);
    render(<><ShortMessage /><CopyCode code="LOT-1" /></>);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy the code" })); });
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy. Select the code and copy it.");
  });
});

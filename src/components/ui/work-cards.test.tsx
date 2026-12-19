// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { Truck } from "lucide-react";
import { describe, expect, it } from "vitest";
import { ApprovalCard, LotCard, TaskCard } from "./work-cards";

describe("work cards", () => {
  it("TaskCard: the title, the wait and the button that starts the job", () => {
    render(<TaskCard icon={Truck} title="Unload truck MH 04 KX 2291 from a supplier with an unusually long trading name"
      meta={["Shree Polymers", "PO-2412-031"]} urgency={{ tone: "danger", label: "Waiting 35 min" }}
      action={{ href: "/grn?truck=1", label: "Start unloading", primary: true }} />);
    expect(screen.getByRole("heading", { name: /Unload truck/ })).toHaveClass("[overflow-wrap:anywhere]");
    expect(screen.getByText("Waiting 35 min")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start unloading" })).toHaveAttribute("href", "/grn?truck=1");
  });
  it("ApprovalCard shows the reason and both decisions", () => {
    render(<ApprovalCard kind="Debit note" title="Return 12,000 brass inserts" facts={[{ label: "Lot", value: "RM-2412-0081" }]}
      reason="Thread depth out of tolerance" approve={<button>Approve</button>} sendBack={<button>Send back</button>} />);
    expect(screen.getByText("Thread depth out of tolerance")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });
  it("LotCard marks where the lot is now", () => {
    render(<LotCard lot="RM-2412-0087" name="PP grey granules" qty="1,500" unit="kg" location="RM store › A-03"
      status={{ tone: "ok", label: "Passed QC" }} journey={[{ label: "Gate", state: "done" }, { label: "RM store", state: "now" }]} />);
    expect(screen.getByText("RM store").closest("li")).toHaveAttribute("aria-current", "step");
  });
});

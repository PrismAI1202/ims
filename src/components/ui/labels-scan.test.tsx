// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { LabelPreview } from "./label";
import { PrintSheet } from "./print-sheet";
import { ScanInput } from "./scan";

const data = () => new FormData(screen.getByTestId("f") as HTMLFormElement);

describe("labels and scanning", () => {
  it("a label states its status in words in the band", () => {
    render(<LabelPreview kind="hold" code="RM-2412-0081" name="Brass insert M4" facts={[{ label: "Qty", value: "12,000 pcs" }]}
      band={{ text: "ON HOLD · DO NOT USE", outline: true }} />);
    expect(screen.getByText("ON HOLD · DO NOT USE")).toBeInTheDocument();
    expect(screen.getByText("RM-2412-0081").closest("[data-label]")).toHaveAttribute("data-theme", "light");
  });
  it("PrintSheet posts the printer and copies, offline printers are marked", async () => {
    render(<form data-testid="f"><PrintSheet
      printers={[{ id: "p1", name: "Store printer", where: "near gate", online: true }, { id: "p2", name: "QC printer", where: "QC lab", online: false, offlineSince: "09:10" }]}
      defaultPrinterId="p1" copies={{ name: "copies", defaultValue: 2 }} pdf={{ label: "PDF on A4", hint: "8 per sheet" }}
      submitLabel={(n) => `Print ${n} labels`} labels={{ printer: "Printer", copies: "Copies", ready: "Ready", offline: "Offline since", reason: "Why reprint?", less: "Less", more: "More" }} /></form>);
    expect(data().get("printer")).toBe("p1");
    expect(data().get("copies")).toBe("2");
    expect(screen.getByText(/Offline since 09:10/)).toBeInTheDocument();
    await userEvent.click(screen.getByText("PDF on A4"));
    expect(data().get("printer")).toBe("pdf");
  });
  it("ScanInput accepts a typed number when the camera cannot read the tag", async () => {
    render(<form data-testid="f"><ScanInput name="lot" label="Lot" placeholder="RM-…" findLabel="Find" scanTitle="Scan lot tag" scanHint="Hold the QR inside the frame" orTypeLabel="or type the number" /></form>);
    await userEvent.type(screen.getByLabelText("Lot"), "RM-2412-0087");
    expect(data().get("lot")).toBe("RM-2412-0087");
  });
});

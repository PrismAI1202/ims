// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DefaultCheck } from "@/lib/qc-presets";
import { CheckNameBox } from "./check-name-box";

afterEach(cleanup);
const options: DefaultCheck[] = [
  { id: "1", label: "No flash marks", stages: ["FIRST_QC"], check: { key: "c1", label: "No flash marks", type: "ok" } },
  { id: "2", label: "Part weight", stages: ["FIRST_QC"], check: { key: "c1", label: "Part weight", type: "measure", unit: "g" } },
];
function Box({ onPick }: { onPick: (d: DefaultCheck) => void }) {
  const [v, setV] = useState("");
  return <CheckNameBox label="Name" value={v} onType={setV} onPick={onPick} options={options} stages={["FIRST_QC"]} used={[]} start={false} />;
}

describe("the name of a check", () => {
  it("offers the default checks on a click, and the arrow keys and Enter pick one", () => {
    const onPick = vi.fn();
    render(<Box onPick={onPick} />);
    const box = screen.getByRole("combobox");
    fireEvent.click(box);
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.change(box, { target: { value: "weight" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith(options[1]);
    expect(screen.queryByRole("option")).toBeNull();
  });
  it("takes any other name as a new check", () => {
    const onPick = vi.fn();
    render(<Box onPick={onPick} />);
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "Gate cut clean" } });
    expect(screen.getByText(/is a new check, for this preset only/)).toBeTruthy();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onPick).not.toHaveBeenCalled();
    expect((box as HTMLInputElement).value).toBe("Gate cut clean");
  });
});

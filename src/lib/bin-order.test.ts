import { expect, it } from "vitest";
import { binChoices } from "./bin-order";

it("offers the bins that hold the item, then empty ones, then the rest", () => {
  const bins = ["F1", "F2", "F3", "F4"].map((code) => ({ code }));
  expect(binChoices(bins, "A", [{ bin: "F1", item: "B" }, { bin: "F4", item: "A" }, { bin: "F4", item: "B" }]).map((b) => b.label)).toEqual(["F4 · holds A", "F2 · empty", "F3 · empty", "F1"]);
});

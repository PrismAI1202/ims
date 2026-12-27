import { describe, expect, it } from "vitest";
import { returnTo } from "./quality-tabs";

describe("returnTo", () => {
  it("takes only Stores and Traceability addresses", () => {
    expect(returnTo("/stock?store=wip&view=staging")).toBe("/stock?store=wip&view=staging");
    expect(returnTo("/trace?q=LOT-1&stage=6")).toBe("/trace?q=LOT-1&stage=6");
    for (const x of ["https://example.com/trace?q=1", "//example.com", "/orders?x=1", "", null, undefined]) expect(returnTo(x)).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { basePo } from "./po-tracker";

describe("basePo", () => {
  it("joins a PO number loaded once per week back into one PO", () => {
    expect(basePo("A2607-0706/W1")).toBe("A2607-0706");
    expect(basePo("A2607-0706 / WK12")).toBe("A2607-0706");
    expect(basePo("4500012345")).toBe("4500012345");
    expect(basePo(null)).toBeNull();
  });
});

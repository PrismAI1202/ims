import { describe, expect, it } from "vitest";
import { isThemedRoute } from "./themed-routes";

describe("isThemedRoute", () => {
  it("lets the gallery follow the theme", () => { expect(isThemedRoute("/ui")).toBe(true); });
  it("keeps old screens light", () => {
    expect(isThemedRoute("/stock")).toBe(false);
    expect(isThemedRoute("/uix")).toBe(false);
  });
});

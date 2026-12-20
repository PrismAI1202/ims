import { describe, expect, it } from "vitest";
import { PDIR_CHECKS, pdirResult } from "./pdir";

const all = (v: boolean) => Object.fromEntries(PDIR_CHECKS.map((c) => [c.key, v]));
describe("pdirResult", () => {
  it("passes only when every check is OK, and waits for every answer", () => {
    expect(pdirResult(all(true))).toBe("PASSED");
    expect(pdirResult({ ...all(true), label: false })).toBe("FAILED");
    expect(pdirResult({ size: false })).toBeNull();
  });
});

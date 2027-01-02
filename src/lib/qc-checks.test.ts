import { describe, expect, it } from "vitest";
import { checksFor, readAnswers, reasonText } from "./qc-checks";

const from = (o: Record<string, string>) => (k: string) => o[k] ?? null;
const first = { check_shot: "ok", check_flash: "bad", check_sink: "ok", check_burn: "ok", check_colour: "ok", check_size: "ok" };

describe("the QC checklist", () => {
  it("asks about inserts only when the part has them", () => {
    expect(checksFor("FIRST_QC", false).map((c) => c.key)).not.toContain("insert");
    expect(checksFor("FIRST_QC", true)).toHaveLength(7);
  });
  it("needs every check that was shown", () => {
    expect(readAnswers("FIRST_QC", from(first))?.filter((a) => !a.ok).map((a) => a.label)).toEqual(["No flash"]);
    expect(readAnswers("FIRST_QC", from({ ...first, check_insert: "" }))).toBeNull();
    expect(readAnswers("FIRST_QC", from({ ...first, check_size: "" }))).toBeNull();
    expect(readAnswers("FINAL_QC", from({}))).toBeNull();
  });
  it("writes the typed words in place of Other", () => {
    expect(reasonText(["Shade", "Other"], " scuffed ")).toBe("Shade, scuffed");
    expect(reasonText(["Other"], "")).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import { aqlPlan, cleanChecks, failText, holding, holdingParts, judge, offerChecks, presetProblems, readPresetAnswers, sampleOf, stagesFor, toggleStage, type PresetCheck } from "./qc-presets";

const mfi: PresetCheck = { key: "mfi", label: "Melt flow", type: "measure", min: 18, max: 24, unit: "g/10 min", holds: true };
const bags: PresetCheck = { key: "bags", label: "Bag count", type: "count", expect: 20 };
const grade: PresetCheck = { key: "grade", label: "Grade on the bag", type: "pick", options: ["HR-120", "Other"], bad: ["Other"] };
const colour: PresetCheck = { key: "colour", label: "Colour matches", type: "ok" };

describe("the AQL table", () => {
  it("gives the standard plans", () => {
    expect(aqlPlan(5000, "II", 1)).toEqual({ n: 200, reject: 6 });
    expect(aqlPlan(500, "II", 1)).toEqual({ n: 50, reject: 2 });
    expect(aqlPlan(1000, "II", 2.5)).toEqual({ n: 80, reject: 6 });
    expect(aqlPlan(1000, "II", 0.65)).toEqual({ n: 80, reject: 2 });
    expect(aqlPlan(5000, "III", 0.65)).toEqual({ n: 315, reject: 6 });
  });
  it("follows the arrows where a size has no plan, and never asks for more than the lot", () => {
    expect(aqlPlan(200, "II", 1)).toEqual({ n: 50, reject: 2 }); // G points down to H
    expect(aqlPlan(300, "I", 1)).toEqual({ n: 13, reject: 1 }); // F points up to E
    expect(aqlPlan(1_000_000, "III", 1)).toEqual({ n: 1250, reject: 22 }); // R points up to Q
    expect(aqlPlan(10, "II", 1)).toEqual({ n: 10, reject: 1 });
  });
});

describe("how much of a lot to check", () => {
  it("counts parts, packs of weighed material, or says the weight", () => {
    expect(sampleOf({ how: "fixed", pieces: 5 }, { qty: 500, uom: "NOS" }).text).toBe("Check 5 of 500 pieces");
    expect(sampleOf({ how: "fixed", pieces: 5 }, { qty: 3, uom: "NOS" }).text).toBe("Check every piece: 3");
    expect(sampleOf({ how: "pct", pct: 10 }, { qty: 505, uom: "KG", packSize: 25 })).toMatchObject({ n: 3, unit: "packs" });
    expect(sampleOf({ how: "pct", pct: 10 }, { qty: 500, uom: "KG" }).text).toBe("Check 10% of the lot: 50 kg");
    expect(sampleOf({ how: "fixed", pieces: 5 }, { qty: 2, uom: "KG" }).text).toBe("Check 5 samples");
    expect(sampleOf({ how: "aql", level: "II", aql: 1 }, { qty: 5000, uom: "NOS" }).text).toBe("Check 200 of 5,000 pieces. Refuse the lot at 6 bad");
  });
});

describe("answers", () => {
  it("are judged by the preset, not by the inspector", () => {
    expect([judge(mfi, "18"), judge(mfi, "24.1"), judge(mfi, "x"), judge(mfi, "")]).toEqual([true, false, null, null]);
    expect([judge(bags, "20"), judge(bags, "19"), judge(bags, "1.5")]).toEqual([true, false, null]);
    expect([judge(grade, "HR-120"), judge(grade, "Other"), judge(grade, "HR-9")]).toEqual([true, false, null]);
    expect(judge({ ...mfi, min: null }, "-3")).toBe(true);
  });
  it("are kept with the value and the limits of that day, and none may be missing", () => {
    const v: Record<string, string> = { check_mfi: "30", check_bags: "20", check_grade: "HR-120", check_colour: "ok" };
    const got = readPresetAnswers([mfi, bags, grade, colour], (k) => v[k])!;
    expect(got[0]).toEqual({ key: "mfi", label: "Melt flow", ok: false, value: "30 g/10 min", want: "18 to 24 g/10 min", holds: true });
    expect(got[3]).toEqual({ key: "colour", label: "Colour matches", ok: true });
    expect(holding(got).map((a) => a.key)).toEqual(["mfi"]);
    expect(readPresetAnswers([mfi, bags], (k) => ({ check_mfi: "20" } as Record<string, string>)[k])).toBeNull();
  });
});

describe("a preset", () => {
  const ok = { name: "Resin basic", stages: ["IQC" as const], categories: ["RM_RESIN"], sampling: { how: "fixed" as const, pieces: 5 }, checks: [mfi, bags, grade, colour] };
  it("says what is missing", () => {
    expect(presetProblems(ok)).toEqual([]);
    expect(presetProblems({ ...ok, categories: ["FG"] })[0]).toContain("IQC preset is for");
    expect(presetProblems({ ...ok, checks: [{ ...mfi, min: null, max: null }] })[0]).toContain("lowest or a highest");
    expect(presetProblems({ ...ok, checks: [{ ...mfi, min: 30 }] })[0]).toContain("above the highest");
    expect(presetProblems({ ...ok, checks: [{ ...grade, bad: ["HR-120", "Other"] }] })[0]).toContain("must be OK");
    expect(presetProblems({ ...ok, checks: [colour, { ...colour, key: "b" }] })).toEqual(["Two checks have the same name."]);
  });
  it("keeps only what belongs to a check, each with a key of its own", () => {
    const c = cleanChecks([{ key: "a", label: " Gap ", type: "measure", min: "1.5", max: "", options: ["x"] }, { key: "a", label: "B", type: "nope" }]);
    expect(c[0]).toEqual({ key: "a", label: "Gap", type: "measure", min: 1.5, max: null, unit: "", tool: "" });
    expect(c[1]).toMatchObject({ key: "ax", type: "ok" });
  });
  it("holds the part or the lot, never both", () => {
    const [both, part] = cleanChecks([{ key: "a", label: "A", type: "ok", holds: true, holdsPart: true }, { key: "b", label: "B", type: "ok", photo: true, holdsPart: true }]);
    expect([both.holds, both.holdsPart, failText(both), failText(part), failText(colour)]).toEqual([true, undefined, "Hold the lot", "Photo, hold the part", ""]);
    const got = readPresetAnswers([part], () => "bad")!;
    expect([holding(got).length, holdingParts(got).length]).toEqual([0, 1]);
  });
  it("knows which checks an item needs", () => {
    expect(stagesFor("FG")).toEqual(["FIRST_QC", "PDI"]);
    expect(stagesFor("FG", true)).toEqual(["FIRST_QC", "FINAL_QC", "PDI"]);
    expect([stagesFor("RM_RESIN"), stagesFor("PACKAGING"), stagesFor("REGRIND")]).toEqual([["IQC"], [], []]);
  });
});

describe("a preset used at several checks", () => {
  it("can be for any checks of finished goods together, but IQC stands alone", () => {
    expect(toggleStage(["PDI"], "FIRST_QC")).toEqual(["FIRST_QC", "PDI"]);
    expect(toggleStage(["FIRST_QC", "PDI"], "IQC")).toEqual(["IQC"]);
    expect(toggleStage(["IQC"], "PDI")).toEqual(["PDI"]);
    expect(toggleStage(["PDI"], "PDI")).toEqual([]);
    const p = { name: "Parts", stages: ["FIRST_QC" as const, "PDI" as const], categories: ["FG"], sampling: { how: "all" as const }, checks: [colour] };
    expect(presetProblems(p)).toEqual([]);
    expect(presetProblems({ ...p, stages: [] })[0]).toBe("Choose when the check is done.");
    expect(presetProblems({ ...p, stages: ["IQC", "PDI"] })[0]).toContain("can't be used at the other checks");
  });
});

describe("the default checks offered", () => {
  const all = [{ label: "Colour match", stages: ["IQC" as const] }, { label: "No flash marks", stages: ["FIRST_QC" as const] }, { label: "No sink marks", stages: ["FIRST_QC" as const] }];
  const names = (typed: string, used: string[] = []) => offerChecks(all, typed, ["FIRST_QC"], used).map((c) => c.label);
  it("start with those of the preset's own checks, and leave out what it has", () => {
    expect(names("")).toEqual(["No flash marks", "No sink marks", "Colour match"]);
    expect(names("", ["no FLASH marks"])).toEqual(["No sink marks", "Colour match"]);
  });
  it("match every word typed, in either spelling of colour", () => {
    expect(names("marks sink")).toEqual(["No sink marks"]);
    expect(names("color")).toEqual(["Colour match"]);
  });
});

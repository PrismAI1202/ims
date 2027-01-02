// The standard checklists of First QC and Final QC, for parts that have no QC preset (lib/qc-presets.ts), and the reasons offered when
// parts are off. Pure, for the form, the actions and the report alike.

export interface QcCheck { key: string; label: string; /** What is wrong when it is crossed: the words on the report. */ bad: string; /** Only for parts with something moulded in. */ insert?: boolean }
export type CheckStage = "FIRST_QC" | "FINAL_QC";
/** An answer as kept on the report, with the label of that day. */
export interface CheckAnswer {
  key: string; label: string; ok: boolean;
  /** From a QC preset (lib/qc-presets.ts): what was measured, counted or picked, what it had to be, and whether it stops the whole lot or the failed parts. */ value?: string; want?: string; holds?: boolean; holdsPart?: boolean;
  /** The picture of a failed check (a file reference). */ photo?: string;
}

const CHECKS: Record<CheckStage, QcCheck[]> = {
  FIRST_QC: [
    { key: "shot", label: "No short shot", bad: "Short shot" },
    { key: "flash", label: "No flash", bad: "Flash" },
    { key: "sink", label: "No sink marks", bad: "Sink marks" },
    { key: "burn", label: "No burn marks", bad: "Burn marks" },
    { key: "colour", label: "Colour match", bad: "Wrong colour" },
    { key: "size", label: "Dimension OK", bad: "Dimension out" },
    { key: "insert", label: "Insert seated", bad: "Insert not seated", insert: true },
  ],
  FINAL_QC: [
    { key: "fitted", label: "BOPs fitted", bad: "BOP missing" },
    { key: "locked", label: "BOPs locked", bad: "BOP loose" },
    { key: "damage", label: "No assembly damage", bad: "Assembly damage" },
    { key: "fit", label: "Fixture fit", bad: "Doesn't fit the fixture" },
    { key: "label", label: "Label correct", bad: "Wrong label" },
  ],
};
/** What a lot is checked for. `inserts`: its parts have something moulded in. */
export const checksFor = (stage: CheckStage, inserts: boolean) => CHECKS[stage].filter((c) => inserts || !c.insert);

export const OTHER = "Other";
/** Why parts are accepted on deviation. `Other` asks for the words. */
export const DEVIATION_REASONS = ["Shade", "Minor flash", "Minor sink", "Customer OK", OTHER];
/** Why parts failed, beside the checks that are crossed. */
export const FAIL_REASONS = ["Damaged", OTHER];

/** The reason as the report keeps it: what was picked, with the typed words in place of "Other". */
export const reasonText = (picked: readonly string[], other: string) => picked.map((r) => (r === OTHER ? other.trim() : r)).filter(Boolean).join(", ");

/** The answers posted as `check_<key>` = ok | bad, or null while one is missing. */
export function readAnswers(stage: CheckStage, get: (name: string) => unknown): CheckAnswer[] | null {
  const out: CheckAnswer[] = [];
  for (const c of CHECKS[stage]) {
    const v = get(`check_${c.key}`);
    if (v === "ok" || v === "bad") out.push({ key: c.key, label: c.label, ok: v === "ok" });
    else if (v === "" || !c.insert) return null; // a check the form didn't show posts nothing at all
  }
  return out;
}

/** Answers as they come back from the database. */
export const storedAnswers = (v: unknown): CheckAnswer[] => (Array.isArray(v) ? (v as CheckAnswer[]) : []);

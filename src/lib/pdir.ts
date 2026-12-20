// The pre-dispatch check (PDIR): what QA looks at on each lot of a load, and what the answers add up to. Pure.

export const PDIR_CHECKS = [
  { key: "size", label: "Sizes", ask: "Sizes match the drawing" },
  { key: "look", label: "Look", ask: "No flash, marks, short shots or wrong colour" },
  { key: "fit", label: "Fit", ask: "Parts fit and work as they should" },
  { key: "pack", label: "Packing", ask: "Count and packing are right" },
  { key: "label", label: "Label", ask: "Box labels match the part and the PO" },
] as const;
export type PdirCheckKey = (typeof PDIR_CHECKS)[number]["key"];
export interface PdirChecks { answers: Partial<Record<PdirCheckKey, boolean>>; sizes: string }

/** Passed only when every check is OK. Null while an answer is missing. */
export function pdirResult(answers: PdirChecks["answers"]): "PASSED" | "FAILED" | null {
  if (PDIR_CHECKS.some((c) => answers[c.key] === undefined)) return null;
  return PDIR_CHECKS.every((c) => answers[c.key]) ? "PASSED" : "FAILED";
}

/** Checks as they come back from the database. */
export function readChecks(v: unknown): PdirChecks {
  const o = (v ?? {}) as Partial<PdirChecks>;
  return { answers: o.answers ?? {}, sizes: o.sizes ?? "" };
}

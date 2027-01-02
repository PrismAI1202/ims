// QC presets: a ready checklist for one check, tagged to the items it is for. Pure: the preset screens, the checks in Quality and the
// services all read the rules here. What an answer means is decided here too, never typed by the inspector: a measurement outside its
// limits is not OK.

import type { CheckAnswer } from "./qc-checks";

export const PRESET_STAGES = [
  { key: "IQC", label: "IQC", when: "When material arrives at the gate", what: "resin, masterbatch and bought-out parts" },
  { key: "FIRST_QC", label: "First QC", when: "After moulding", what: "finished goods" },
  { key: "FINAL_QC", label: "Final QC", when: "After assembly, before the store", what: "finished goods with assembly" },
  { key: "PDI", label: "PDI", when: "Before the truck leaves", what: "finished goods" },
] as const;
export type PresetStage = (typeof PRESET_STAGES)[number]["key"];
export const isPresetStage = (s: unknown): s is PresetStage => PRESET_STAGES.some((x) => x.key === s);
export const presetStage = (k: PresetStage) => PRESET_STAGES.find((s) => s.key === k)!;

/** The kinds of item a preset of a stage can be tagged to. */
export const categoriesFor = (stage: PresetStage): string[] => (stage === "IQC" ? ["RM_RESIN", "RM_MASTERBATCH", "RM_ADDITIVE", "RM_FILLER", "BOP"] : ["FG"]);
/** The kinds of item a preset can be tagged to. Its checks are all of bought material (IQC), or all of finished goods. */
export const kindsFor = (stages: readonly PresetStage[]): string[] => (stages.length ? categoriesFor(stages[0]) : []);
/** Ticks a check on or off. IQC is for other products than the rest, so it stands alone. */
export function toggleStage(stages: readonly PresetStage[], s: PresetStage): PresetStage[] {
  return inOrder(stages.includes(s) ? stages.filter((x) => x !== s) : [...stages.filter((x) => (x === "IQC") === (s === "IQC")), s]);
}
/** Each check once, in the order a lot goes through them. */
export const inOrder = (stages: readonly unknown[]): PresetStage[] => PRESET_STAGES.map((s) => s.key).filter((k) => stages.includes(k));
/** "First QC and PDI". */
export const stagesText = (stages: readonly PresetStage[]) => stages.map((s) => presetStage(s).label).join(", ").replace(/, ([^,]*)$/, " and $1");
/** The checks an item of this kind should have a preset for. Final QC only when its BOM has something fitted at assembly. Packaging and regrind need none. */
export const stagesFor = (category: string, assembled = false): PresetStage[] =>
  category === "FG" ? (assembled ? ["FIRST_QC", "FINAL_QC", "PDI"] : ["FIRST_QC", "PDI"]) : categoriesFor("IQC").includes(category) ? ["IQC"] : [];

// ───────── How much to check ─────────

export const AQL_LEVELS = ["I", "II", "III"] as const;
export const AQL_VALUES = [0.65, 1, 2.5] as const;
export type Sampling =
  | { how: "fixed"; pieces: number }
  | { how: "pct"; pct: number }
  | { how: "aql"; level: (typeof AQL_LEVELS)[number]; aql: (typeof AQL_VALUES)[number] }
  | { how: "all" };

// ISO 2859-1, single sampling, normal inspection. Code letters A to R (no I, O) by lot size and general level; the acceptance numbers
// of an AQL run down the sizes in one series, and where the table has an arrow the nearest plan it points to is used.
const SIZES = [2, 3, 5, 8, 13, 20, 32, 50, 80, 125, 200, 315, 500, 800, 1250, 2000];
const LOTS = [8, 15, 25, 50, 90, 150, 280, 500, 1200, 3200, 10000, 35000, 150000, 500000, Infinity];
const LETTER: Record<(typeof AQL_LEVELS)[number], number[]> = {
  I: [0, 0, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  II: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  III: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
};
const ACCEPT = [1, 2, 3, 5, 7, 10, 14, 21];
/** The letter with acceptance number 0 for each AQL; 1, 2, 3 … start three letters on. */
const ZERO: Record<(typeof AQL_VALUES)[number], number> = { 0.65: 5, 1: 4, 2.5: 2 };

/** Pieces to check out of `lot`, and how many bad ones refuse it. */
export function aqlPlan(lot: number, level: (typeof AQL_LEVELS)[number], aql: (typeof AQL_VALUES)[number]): { n: number; reject: number } {
  const letter = LETTER[level][LOTS.findIndex((max) => lot <= max)], zero = ZERO[aql];
  const at = letter <= zero + 1 ? zero : Math.min(Math.max(letter, zero + 3), zero + 2 + ACCEPT.length);
  const n = SIZES[at], ac = at === zero ? 0 : ACCEPT[at - zero - 3];
  return n >= lot ? { n: lot, reject: ac + 1 } : { n, reject: ac + 1 };
}

const nf = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
/** What a plan says for one lot. Material kept by weight is counted in its packs when a pack size is known. */
export function sampleOf(s: Sampling, lot: { qty: number; uom: string; packSize?: number | null }): { n: number; unit: string; reject?: number; text: string } {
  const weighed = lot.uom.toUpperCase() !== "NOS", packs = weighed && lot.packSize ? Math.ceil(lot.qty / lot.packSize - 1e-9) : null;
  const size = Math.max(1, packs ?? Math.ceil(lot.qty)), unit = packs !== null ? "packs" : weighed ? "samples" : "pieces";
  if (weighed && packs === null && s.how !== "fixed") { // no count to take a share of
    return s.how === "pct" ? { n: 0, unit: lot.uom.toLowerCase(), text: `Check ${nf(s.pct)}% of the lot: ${nf((lot.qty * s.pct) / 100)} ${lot.uom.toLowerCase()}` }
      : { n: 0, unit, text: s.how === "all" ? "Check the whole lot" : "Set the item's pack size to get a sample from the AQL table" };
  }
  const word = (n: number) => (n === 1 ? unit.slice(0, -1) : unit), all = (n: number) => (n >= size ? `Check every ${unit.slice(0, -1)}: ${nf(size)}` : null);
  if (s.how === "all") return { n: size, unit, text: all(size)! };
  if (s.how === "aql") { const p = aqlPlan(size, s.level, s.aql); return { n: p.n, unit, reject: p.reject, text: `${all(p.n) ?? `Check ${nf(p.n)} of ${nf(size)} ${unit}`}. Refuse the lot at ${p.reject} bad` }; }
  const n = Math.min(packs === null && weighed ? Infinity : size, s.how === "fixed" ? s.pieces : Math.max(1, Math.ceil((size * s.pct) / 100 - 1e-9)));
  return { n, unit, text: unit === "samples" ? `Check ${nf(n)} ${word(n)}` : all(n) ?? `Check ${nf(n)} of ${nf(size)} ${unit}` };
}
/** The plan in words, for lists: "5 pieces a lot". */
export const samplingText = (s: Sampling) => s.how === "fixed" ? `${nf(s.pieces)} ${s.pieces === 1 ? "piece" : "pieces"} a lot` : s.how === "pct" ? `${nf(s.pct)}% of the lot` : s.how === "aql" ? `AQL ${s.aql.toFixed(2).replace(/0$/, "")}, level ${s.level}` : "Every piece";

// ───────── The checks ─────────

export const CHECK_TYPES = [
  { key: "ok", label: "OK / Not OK" }, { key: "measure", label: "Measure" }, { key: "count", label: "Count" }, { key: "pick", label: "Pick one" },
] as const;
export type CheckType = (typeof CHECK_TYPES)[number]["key"];
export interface PresetCheck {
  key: string; label: string; type: CheckType;
  /** measure */ min?: number | null; max?: number | null; unit?: string; tool?: string;
  /** count: what it must come to; empty = only written down. */ expect?: number | null;
  /** pick: the answers, and those that are not OK. */ options?: string[]; bad?: string[];
  /** A photo is needed when it fails. */ photo?: boolean;
  /** When it fails, the parts that failed can't pass as good, the rest can: at IQC that quantity goes back to the supplier. Never together with `holds`. */ holdsPart?: boolean;
  /** When it fails, none of the lot can pass as good. */ holds?: boolean;
}

/** What happens when a check fails, in words: "Photo, hold the lot". Empty: it is only written on the report. */
export const failText = (c: PresetCheck) => { const t = [c.photo && "photo", c.holds ? "hold the lot" : c.holdsPart && "hold the part"].filter(Boolean).join(", "); return t && t[0].toUpperCase() + t.slice(1); };

/** What an OK answer looks like: "18 to 24 g/10 min". Empty for a plain tick or cross. */
export function wantText(c: PresetCheck): string {
  const u = c.unit ? ` ${c.unit}` : "";
  if (c.type === "measure") return c.min != null && c.max != null ? `${nf(c.min)} to ${nf(c.max)}${u}` : c.min != null ? `${nf(c.min)}${u} or more` : c.max != null ? `${nf(c.max)}${u} or less` : "";
  return c.type === "count" && c.expect != null ? `${nf(c.expect)} expected` : "";
}

/** How a check is answered, for lists: "Measure, 18 to 24 g/10 min". */
export function answerText(c: PresetCheck): string {
  const type = CHECK_TYPES.find((t) => t.key === c.type)!.label, more = c.type === "pick" ? (c.options ?? []).join(", ") : wantText(c) || (c.type === "measure" ? c.unit : "");
  return more ? `${type}, ${more}` : type;
}

/** A check kept ready to be picked by name (Materials, Default checks). */
export interface DefaultCheck { id: string; label: string; stages: PresetStage[]; check: PresetCheck }
/** The default checks offered for what is typed: those of the preset's own checks first. Every word typed must be in the name. */
export function offerChecks<T extends Pick<DefaultCheck, "label" | "stages">>(all: readonly T[], typed: string, stages: readonly PresetStage[], used: readonly string[]): T[] {
  const plain = (s: string) => s.toLowerCase().replaceAll("colour", "color"); // either spelling finds it
  const words = plain(typed).split(/\s+/).filter(Boolean), has = new Set(used.map((u) => u.trim().toLowerCase()));
  const own = (d: T) => d.stages.some((s) => stages.includes(s)), left = all.filter((d) => !has.has(d.label.toLowerCase()) && words.every((w) => plain(d.label).includes(w)));
  return [...left.filter(own), ...left.filter((d) => !own(d))];
}

/** Whether an answer is OK, or null while there is none (or it isn't one). A plain check is answered "ok" or "bad". */
export function judge(c: PresetCheck, raw: string): boolean | null {
  const v = raw.trim();
  if (!v) return null;
  if (c.type === "ok") return v === "ok" ? true : v === "bad" ? false : null;
  if (c.type === "pick") return c.options?.includes(v) ? !c.bad?.includes(v) : null;
  const n = Number(v);
  if (!Number.isFinite(n) || (c.type === "count" && (n < 0 || !Number.isInteger(n)))) return null;
  return c.type === "count" ? c.expect == null || n === c.expect : (c.min == null || n >= c.min) && (c.max == null || n <= c.max);
}

/** The answers posted as `check_<key>`, or null while one is missing. `photoOf` gives the picture saved for a failed check. */
export function readPresetAnswers(checks: PresetCheck[], get: (name: string) => unknown): CheckAnswer[] | null {
  const out: CheckAnswer[] = [];
  for (const c of checks) {
    const raw = String(get(`check_${c.key}`) ?? ""), ok = judge(c, raw);
    if (ok === null) return null;
    const want = wantText(c);
    out.push({
      key: c.key, label: c.label, ok, ...(c.type !== "ok" && { value: `${raw.trim()}${c.type === "measure" && c.unit ? ` ${c.unit}` : ""}` }),
      ...(want && { want }), ...(c.holds ? { holds: true } : c.holdsPart && { holdsPart: true }),
    });
  }
  return out;
}
/** The failed checks that stop the whole lot. */
export const holding = (answers: CheckAnswer[]) => answers.filter((a) => a.holds && !a.ok);
/** The failed checks whose failed parts can't pass as good. */
export const holdingParts = (answers: CheckAnswer[]) => answers.filter((a) => a.holdsPart && !a.ok);

/** What is wrong with one check, apart from limits still to fill in. `at` names it. */
export function checkProblems(c: PresetCheck, at: string): string[] {
  const out: string[] = [];
  if (c.type === "measure" && c.min != null && c.max != null && c.min > c.max) out.push(`${at}: the lowest value is above the highest.`);
  if (c.type === "count" && c.expect != null && !(Number.isInteger(c.expect) && c.expect >= 0)) out.push(`${at}: the expected count is a whole number.`);
  if (c.type === "pick") {
    if ((c.options?.length ?? 0) < 2) out.push(`${at} needs at least two answers to choose from.`);
    else if (c.options!.every((o) => c.bad?.includes(o))) out.push(`${at}: at least one answer must be OK.`);
  }
  return out;
}

/** What is wrong with a preset, in the order of its form. Empty: it can be saved. */
export function presetProblems(p: { name: string; stages: PresetStage[]; categories: string[]; sampling: Sampling; checks: PresetCheck[] }): string[] {
  const out: string[] = [];
  if (p.name.trim().length < 3) out.push("Give the preset a name.");
  if (!p.stages.length) out.push("Choose when the check is done.");
  else if (p.stages.length > 1 && p.stages.includes("IQC")) out.push("IQC checks bought material, so its presets can't be used at the other checks.");
  else if (!p.categories.length) out.push("Choose which kinds of item can use it.");
  else if (p.categories.some((c) => !kindsFor(p.stages).includes(c))) out.push(`A ${stagesText(p.stages)} preset is for ${p.stages.length > 1 ? "finished goods" : presetStage(p.stages[0]).what}.`);
  const s = p.sampling;
  if (s.how === "fixed" && !(Number.isInteger(s.pieces) && s.pieces > 0)) out.push("Say how many pieces to check, 1 or more.");
  if (s.how === "pct" && !(s.pct > 0 && s.pct <= 100)) out.push("Say what percent of the lot to check, above 0 and up to 100.");
  if (!p.checks.length) out.push("Add at least one check.");
  p.checks.forEach((c, i) => {
    const at = c.label.trim() ? `“${c.label.trim()}”` : `Check ${i + 1}`;
    if (!c.label.trim()) out.push(`Check ${i + 1} needs a name.`);
    if (c.type === "measure" && c.min == null && c.max == null) out.push(`${at} needs a lowest or a highest value.`);
    out.push(...checkProblems(c, at));
  });
  const names = p.checks.map((c) => c.label.trim().toLowerCase()).filter(Boolean);
  if (new Set(names).size !== names.length) out.push("Two checks have the same name.");
  return out;
}

/** A preset's JSON as it comes from the form or the database, with only what belongs to each kind of check. */
export function cleanChecks(raw: unknown): PresetCheck[] {
  const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((x) => text(x, 40)).filter(Boolean))] : []);
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).slice(0, 40).map((r, i): PresetCheck => {
    const c = (r ?? {}) as Record<string, unknown>, type = CHECK_TYPES.find((t) => t.key === c.type)?.key ?? "ok";
    let key = text(c.key, 20).replace(/[^a-zA-Z0-9]/g, "") || `c${i + 1}`;
    while (seen.has(key)) key += "x";
    seen.add(key);
    const options = list(c.options);
    return {
      key, label: text(c.label, 80), type,
      ...(type === "measure" && { min: num(c.min), max: num(c.max), unit: text(c.unit, 16), tool: text(c.tool, 40) }),
      ...(type === "count" && { expect: num(c.expect) }), ...(type === "pick" && { options, bad: list(c.bad).filter((o) => options.includes(o)) }),
      ...(c.photo ? { photo: true } : {}), ...(c.holds ? { holds: true } : c.holdsPart ? { holdsPart: true } : {}),
    };
  });
}
export function cleanSampling(raw: unknown): Sampling {
  const s = (raw ?? {}) as Record<string, unknown>;
  if (s.how === "pct") return { how: "pct", pct: Number(s.pct) };
  if (s.how === "aql") return { how: "aql", level: AQL_LEVELS.find((l) => l === s.level) ?? "II", aql: AQL_VALUES.find((a) => a === Number(s.aql)) ?? 1 };
  return s.how === "all" ? { how: "all" } : { how: "fixed", pieces: Number(s.pieces) };
}

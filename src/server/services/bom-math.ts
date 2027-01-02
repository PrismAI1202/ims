export type BomLineKind = "RESIN" | "MASTERBATCH" | "REGRIND" | "BOP" | "PACKAGING";
/** Kinds a default BOM line can have. REGRIND is only for old rows and files: regrind is an alternate now (BomAltInput). */
export type DefaultLineKind = Exclude<BomLineKind, "REGRIND">;

export interface BomLineInput {
  itemId: string;
  kind: BomLineKind;
  pct?: number; // blend lines (RESIN / MASTERBATCH / REGRIND), by weight
  qtyPerPart?: number; // BOP / PACKAGING
  supplierId?: string | null; // first choice of supplier (alternate grades from others are alternates)
  stage?: BomStage; // when it is needed; left out, the kind's usual step (stageFor)
}

/** The step of making a part a material is needed for. Only MOULDING materials hold up moulding; the rest are needed after First QC. */
export type BomStage = "MOULDING" | "ASSEMBLY" | "PACKING";
export const BOM_STAGES: { key: BomStage; label: string }[] = [
  { key: "MOULDING", label: "Moulding" }, { key: "ASSEMBLY", label: "Assembly" }, { key: "PACKING", label: "Packaging" },
];
export const stageLabel = (s: BomStage | string) => BOM_STAGES.find((x) => x.key === s)?.label ?? s;

/** A line's step: resin and masterbatch are always moulded; inserts default to moulding and packaging to packing unless chosen. */
export function stageFor(kind: BomLineKind, stage?: BomStage | null): BomStage {
  if (isBlend(kind)) return "MOULDING";
  return stage ?? (kind === "PACKAGING" ? "PACKING" : "MOULDING");
}

/** Lines needed to mould the part (the plan's material check, material requests, booking). Assembly and packing come later. */
export const forMoulding = <T extends { kind: string; stage?: string | null }>(lines: T[]): T[] =>
  lines.filter((l) => stageFor(l.kind as BomLineKind, (l.stage ?? null) as BomStage | null) === "MOULDING");

const BLEND: BomLineKind[] = ["RESIN", "MASTERBATCH", "REGRIND"];
export const isBlend = (k: BomLineKind) => BLEND.includes(k);
/** Materials used by the piece, not by weight in the blend. */
export const BOM_KIND_COUNTED: BomLineKind[] = ["BOP", "PACKAGING"];

// Item categories each line kind may use.
export const KIND_CATEGORY: Record<BomLineKind, string> = {
  RESIN: "RM_RESIN", MASTERBATCH: "RM_MASTERBATCH", REGRIND: "REGRIND", BOP: "BOP", PACKAGING: "PACKAGING",
};

// The BOM line kind follows from the item's category, so forms never ask the user to repeat it.
export function kindForCategory(category: string): BomLineKind | undefined {
  return (Object.keys(KIND_CATEGORY) as BomLineKind[]).find((k) => KIND_CATEGORY[k] === category);
}

const EPS = 0.01;

// Structural rules of the default BOM that need no database (alternates: validateAlternates).
export function validateBomLines(lines: BomLineInput[]): string[] {
  const errors: string[] = [];
  if (lines.length === 0) return ["Add at least one material line."];
  if (lines.some((l) => l.kind === "REGRIND")) errors.push("Regrind isn't part of the default BOM. Allow it as an alternate of the resin instead.");

  if (!lines.some((l) => l.kind === "RESIN")) errors.push("A BOM needs at least one resin line.");

  const seen = new Set<string>();
  for (const l of lines) {
    // A material can be on the BOM once per stage: a screw moulded in and the same screw fitted at assembly are two lines.
    const key = `${l.itemId}|${stageFor(l.kind, l.stage)}`;
    if (seen.has(key)) errors.push("The same item appears twice for the same stage. Put it on one line, or pick another stage.");
    seen.add(key);
    if (isBlend(l.kind)) {
      if (!(l.pct !== undefined && l.pct > 0 && l.pct <= 100)) errors.push("Blend lines need a percentage between 0 and 100.");
    } else if (!(l.qtyPerPart !== undefined && l.qtyPerPart > 0)) {
      errors.push("Insert and packaging lines need a quantity per part greater than 0.");
    }
    if (isBlend(l.kind) && l.stage && l.stage !== "MOULDING") errors.push("Resin and masterbatch are needed for moulding.");
  }

  const blendTotal = lines.filter((l) => isBlend(l.kind)).reduce((s, l) => s + (l.pct ?? 0), 0);
  if (Math.abs(blendTotal - 100) > EPS) {
    errors.push(`Resin + masterbatch must add up to 100% (currently ${round(blendTotal, 3)}%).`);
  }

  return [...new Set(errors)];
}

// ───────── Alternates: what the BOM allows in place of a default material ─────────

/** An approved grade (`gradeId`, up to `maxPct` of the material it stands in for, all its grades together; empty = all of it) or regrind (`itemId`, up to `maxPct` of the shot weight) allowed for the default line of `forItemId`. */
export type BomAltInput =
  | { kind: "GRADE"; forItemId: string; gradeId: string; maxPct?: number | null }
  | { kind: "REGRIND"; forItemId: string; itemId: string; maxPct: number };

/** The most approved grades may replace of one material, in % of it: one limit for all its grades. Null: any amount. */
export function gradeLimit(alts: { kind: string; forItemId: string; maxPct?: number | null }[], forItemId: string): number | null {
  const set = alts.flatMap((a) => (a.kind === "GRADE" && a.forItemId === forItemId && a.maxPct != null ? [Number(a.maxPct)] : []));
  return set.length ? Math.min(...set) : null;
}
/** How a resin's % of the shot can end up at most changed: what always stays, what grades may take and what regrind may take. */
export function resinShares(resinPct: number, gradePct: number | null, regrindPct: number): { stays: number; grades: number; regrind: number } {
  const grades = gradePct === null ? Math.max(0, resinPct - regrindPct) : (resinPct * gradePct) / 100;
  return { grades: round(grades, 3), regrind: round(regrindPct, 3), stays: round(Math.max(0, resinPct - grades - regrindPct), 3) };
}

/**
 * The rules for alternates that need no database: each stands in for a default material, regrind only for a resin and only within that
 * resin's own % and its grade's max-regrind (`limitOf`), every regrind of one resin counted together.
 */
export function validateAlternates(lines: BomLineInput[], alts: BomAltInput[], limitOf: (itemId: string) => number | undefined = () => undefined): string[] {
  const errors: string[] = [];
  const line = new Map(lines.map((l) => [l.itemId, l]));
  const regrindFor = new Map<string, number>();
  for (const a of alts) {
    const l = line.get(a.forItemId);
    if (!l) { errors.push("An alternate is for a material that isn't in the BOM."); continue; }
    if (a.kind === "GRADE") {
      if (a.maxPct != null && !(a.maxPct > 0 && a.maxPct <= 100)) errors.push("A stand-in may replace above 0% and up to 100% of its material.");
      continue;
    }
    if (l.kind !== "RESIN") errors.push("Regrind can only stand in for a resin.");
    if (!(a.maxPct > 0)) errors.push("Give the most regrind allowed, as a % of the shot weight above 0.");
    regrindFor.set(a.forItemId, (regrindFor.get(a.forItemId) ?? 0) + (a.maxPct || 0));
  }
  for (const [itemId, pct] of regrindFor) {
    const l = line.get(itemId)!, limit = limitOf(itemId);
    if (l.kind === "RESIN" && pct > (l.pct ?? 0) + 1e-9) errors.push(`Regrind can't be more than the resin it replaces (${round(l.pct ?? 0, 3)}%).`);
    if (limit !== undefined && pct > limit + 1e-9) errors.push(`Regrind up to ${round(pct, 3)}% is more than this grade allows (${limit}%).`);
    const grades = gradeLimit(alts, itemId);
    if (l.kind === "RESIN" && grades !== null && grades < 100 && pct <= (l.pct ?? 0) && ((l.pct ?? 0) * grades) / 100 + pct > (l.pct ?? 0) + 1e-9) {
      errors.push(`Stand-ins (${round(grades, 3)}% of the resin) and regrind (${round(pct, 3)}% of the shot) together are more than the resin they replace. Lower one of them.`);
    }
  }
  const keys = alts.map((a) => (a.kind === "GRADE" ? `g${a.gradeId}` : `r${a.itemId}`));
  if (new Set(keys).size !== keys.length) errors.push("The same alternate is listed twice.");
  return [...new Set(errors)];
}

/**
 * Old BOM files and fixtures had regrind as a blend line inside the 100%. Each such line becomes a regrind alternate of the main resin,
 * allowed up to the same %, and its % goes back onto that resin (what the migration did to the stored BOMs).
 */
export function splitRegrind(lines: BomLineInput[]): { lines: BomLineInput[]; alternates: BomAltInput[] } {
  const regrind = lines.filter((l) => l.kind === "REGRIND");
  const main = lines.filter((l) => l.kind === "RESIN").sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))[0];
  if (!regrind.length || !main) return { lines, alternates: [] };
  const extra = regrind.reduce((a, l) => a + (l.pct ?? 0), 0);
  return {
    lines: lines.filter((l) => l.kind !== "REGRIND").map((l) => (l === main ? { ...l, pct: round((l.pct ?? 0) + extra, 3) } : l)),
    alternates: regrind.map((l) => ({ kind: "REGRIND", forItemId: main.itemId, itemId: l.itemId, maxPct: l.pct ?? 0 })),
  };
}

// The strictest max-regrind among a BOM's resins (undefined = none configured): regrind dilutes every resin in the blend.
export function regrindLimit(lines: { kind: BomLineKind; maxRegrindPct?: number | null }[]): number | undefined {
  const limits = lines.filter((l) => l.kind === "RESIN" && l.maxRegrindPct !== null && l.maxRegrindPct !== undefined).map((l) => Number(l.maxRegrindPct));
  return limits.length ? Math.min(...limits) : undefined;
}

// Regrind as a percentage of the blend material actually fed to the machine, by weight (null when no blend material is given).
export function regrindShare(uses: { kind: BomLineKind; qty: number }[]): number | null {
  const blend = uses.filter((u) => isBlend(u.kind));
  const total = blend.reduce((s, u) => s + u.qty, 0);
  if (!(total > 0)) return null;
  return round((blend.filter((u) => u.kind === "REGRIND").reduce((s, u) => s + u.qty, 0) / total) * 100, 3);
}

export interface BookingMath {
  lines: BomLineInput[];
  cavities: number;
  partWeightG: number;
  runnerWeightG: number; // per shot
  shots: number;
  goodParts: number;
  rejectParts: number;
}

export const round = (n: number, dp = 4) => Math.round(n * 10 ** dp) / 10 ** dp;

// Runner/sprue produced by `shots` shots, in kg.
export const runnerKg = (shots: number, runnerWeightG: number) => round((shots * runnerWeightG) / 1000, 3);

// Expected material use for a booking. Blend lines scale with everything that went through the
// machine (parts + runner); inserts go into every moulded part, rejects included; packaging only
// packs good parts.
export function expectedConsumption(b: BookingMath): { itemId: string; kind: BomLineKind; expectedQty: number }[] {
  const shotWeightG = b.cavities * b.partWeightG + b.runnerWeightG;
  const materialKg = (b.shots * shotWeightG) / 1000;
  return b.lines.map((l) => {
    let qty: number;
    if (isBlend(l.kind)) qty = (materialKg * (l.pct ?? 0)) / 100;
    else if (l.kind === "BOP") qty = (l.qtyPerPart ?? 0) * (b.goodParts + b.rejectParts);
    else qty = (l.qtyPerPart ?? 0) * b.goodParts;
    return { itemId: l.itemId, kind: l.kind, expectedQty: round(qty, 4) };
  });
}

// Parts can never exceed what the mould physically makes in the shots recorded.
export function validateBooking(b: { shots: number; goodParts: number; rejectParts: number; cavities: number }): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(b.shots) || b.shots <= 0) errors.push("Shots must be a whole number above 0.");
  if (!Number.isInteger(b.goodParts) || b.goodParts < 0) errors.push("Good parts must be 0 or more.");
  if (!Number.isInteger(b.rejectParts) || b.rejectParts < 0) errors.push("Rejected parts must be 0 or more.");
  const max = b.shots * b.cavities;
  if (errors.length === 0 && b.goodParts + b.rejectParts > max) {
    errors.push(`Good + rejected parts (${b.goodParts + b.rejectParts}) exceed what ${b.shots} shots × ${b.cavities} cavities can make (${max}).`);
  }
  return errors;
}

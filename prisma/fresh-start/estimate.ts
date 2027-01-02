// A first guess at how a part on PO 1303810595 is made, from the only two things the PO says about it: its name and its price. It fills
// the BOM drafts so there is something to correct; none of it was measured. Pure.
//
// Weight: half the price is taken to be plastic (a quarter for chrome parts and assemblies, which carry more bought work), at a usual
// price per kg for the resin. Everything about the mould follows from the weight.

export type Mat = keyof typeof MATERIALS;
type Kind = "RM_RESIN" | "RM_MASTERBATCH" | "BOP" | "PACKAGING";
/** `rate`: the ₹/kg the weights were worked out with. It is not a supplier's price and is not loaded as one. */
export const MATERIALS = {
  // From the Dec-26 BOM sheet, loaded by bom-dec26.ts
  absBlack: { code: "ABS-HR120-BLK", name: "ABS HR 120 BLACK", category: "RM_RESIN", polymer: "ABS", rate: 260 },
  bag: { code: "PKG-POLYBAG-10X14", name: 'Poly Bag W10"XL14"', category: "PACKAGING" },
  // Assumed for the drafts
  abs: { code: "ABS-NAT", name: "ABS natural, to colour", category: "RM_RESIN", polymer: "ABS", rate: 200 },
  absPlating: { code: "ABS-PLATING", name: "ABS plating grade (for chrome)", category: "RM_RESIN", polymer: "ABS", rate: 260 },
  pp: { code: "PP-TD20-NAT", name: "PP TD20 natural (20% talc), to colour", category: "RM_RESIN", polymer: "PP", rate: 110 },
  ppBlack: { code: "PP-TD20-BLK", name: "PP TD20 black (20% talc)", category: "RM_RESIN", polymer: "PP", rate: 110 },
  ppGlass: { code: "PP-GF30-BLK", name: "PP GF30 black (30% glass)", category: "RM_RESIN", polymer: "PP", rate: 140 },
  nylonGlass: { code: "PA66-GF30-BLK", name: "PA66 GF30 black (30% glass)", category: "RM_RESIN", polymer: "PA66", rate: 260 },
  pom: { code: "POM-NAT", name: "POM natural (acetal), to colour", category: "RM_RESIN", polymer: "POM", rate: 180 },
  pcAbs: { code: "PC-ABS-NAT", name: "PC+ABS natural, to colour", category: "RM_RESIN", polymer: "PC+ABS", rate: 280 },
  tpe: { code: "TPE-BLK", name: "TPE black (soft)", category: "RM_RESIN", polymer: "TPE", rate: 220 },
  mbBlack: { code: "MB-BLACK", name: "Masterbatch black", category: "RM_MASTERBATCH" },
  mbDark: { code: "MB-DARK-GREY", name: "Masterbatch dark grey (DG)", category: "RM_MASTERBATCH" },
  mbLight: { code: "MB-LIGHT-GREY", name: "Masterbatch light grey (LG)", category: "RM_MASTERBATCH" },
  mbGrey: { code: "MB-GREY", name: "Masterbatch grey", category: "RM_MASTERBATCH" },
  mbEbony: { code: "MB-EBONY", name: "Masterbatch ebony (EB)", category: "RM_MASTERBATCH" },
  clip: { code: "BOP-SPRING-CLIP", name: "Metal spring clip (type to confirm)", category: "BOP" },
  insert: { code: "BOP-INSERT-M6", name: "Brass insert M6 (size to confirm)", category: "BOP" },
  screw: { code: "BOP-SCREW-ST", name: "Self-tapping screw (size to confirm)", category: "BOP" },
  bagBig: { code: "PKG-POLYBAG-24X36", name: 'Poly Bag W24"XL36"', category: "PACKAGING" },
  carton: { code: "PKG-CARTON", name: "Corrugated carton (size to confirm)", category: "PACKAGING" },
} as const satisfies Record<string, { code: string; name: string; category: Kind; polymer?: string; rate?: number }>;

export type Stage = "MOULDING" | "ASSEMBLY" | "PACKING";
export interface Guess {
  /** moulded: one shot from one mould. bought: hardware we only pass on. */
  kind: "moulded" | "bought";
  model: string; note: string;
  partWeightG: number; cavities: number; runnerWeightG: number; shotWeightG: number; cycleSec: number; tonnage: number;
  lines: { mat: Mat; value: number; stage: Stage }[]; // % for resin and masterbatch, per part for the rest (kg for bags)
}

const MODELS: [RegExp, string][] = [
  [/^(ALNGICV|NGICV)/, "AL NG ICV"], [/^(ALNGC|LNGC)/, "AL NGC"], [/^ALNGIT/, "AL NG IT"], [/^MBUS/, "MBUS"], [/^ACEDICOR|^ACE DICOR/, "Ace Dicor"], [/^ACEMAGIC/, "Ace Magic"], [/^ACE EDGE/, "Ace Edge"], [/^ACE/, "Ace"],
  [/1516/, "Tata Signa 1516"], [/^TATA INTRA/, "Tata Intra"], [/^CLASSIC-2/, "Escorts Classic-2"], [/^COMPACT 35/, "Escorts Compact 35 HP"], [/^ESCORT/, "Escorts"], [/^KUBOTA MU49|MU49/, "Kubota MU49"], [/^KUBOTA D35/, "Kubota D35"],
  [/^AL MBP/, "AL MBP"], [/^AL G45/, "AL G45"], [/^AL SPLIT/, "Ashok Leyland"], [/^CNH/, "CNH LSM"], [/^TML JUPITER/, "TML Jupiter"], [/CRDI/, "CRDI 90 HP"], [/CRC TIMING/, "CRC engine"],
];

// First match wins, so the special cases come first.
const RESIN: [RegExp, "abs" | "pp" | "ppGlass" | "nylonGlass" | "pom" | "pcAbs" | "tpe" | "absPlating"][] = [
  [/CHROME|CRPL/, "absPlating"],
  [/EXTRACTOR (SEAL|FLAP)|GRIP-HYD/, "tpe"],
  [/FAN SHROUD|GRIP-FENDER/, "ppGlass"],
  [/WINDING LEVER|TIMING COVER|ALTERNATOR|JUPITER|LATCH PLUNGER|PANEL BASE PLATE|STATER MOTOR|LEVER_LH|HYD LEVER LSDG/, "nylonGlass"],
  [/CONNECTING LINK|STOPPER|DOG HOUSE/, "pom"],
  [/HEAD ?LAMP|GRILL|PC\+ABS/, "pcAbs"],
  [/DUCT|WHEEL ARCH|ENGINE ?SHIELD|ENGINE SIDE|ENGINE SIDE CVR|SKIRT|CLADDING|HOOD (FRONT|SIDE|REAR|LOWER)|BATTERY|DEFLECTOR|BUMPER|GLOVE BOX (BIN|LID)|FLOOR CONSOLE|FLRCNSL|POCKET|PILLAR|TRIM|TOPPER PAD|BOTTLE HOLDER|CLOSE LID BIN|OPEN BIN|SEAL RAIL|TRAY$|COLUMNSUPPORT|FENDER PIPE|AERO CORNER|CUP HOLDER/, "pp"],
];
const COLOUR: [RegExp, Mat][] = [
  [/BLACK|BLK/, "mbBlack"], [/\bDG\b|LHDG|RHDG|DARK GREY/, "mbDark"], [/\bLG\b/, "mbLight"], [/\bEB\b/, "mbEbony"], [/GREY/, "mbGrey"],
];

const round = (g: number) => (g >= 100 ? Math.round(g / 5) * 5 : g >= 10 ? Math.round(g) : Math.max(1, Math.round(g * 2) / 2));
const step = <T,>(x: number, table: [number, T][]): T => table.find(([max]) => x < max)?.[1] ?? table[table.length - 1][1];

export function estimate(rawName: string, price: number): Guess {
  const name = rawName.toUpperCase(), model = MODELS.find(([r]) => r.test(name))?.[1] ?? "";
  if (/SCREW/.test(name)) {
    return { kind: "bought", model, note: "Bought hardware, not moulded here (HSN 73181500). It has no resin or mould: decide who supplies it.", partWeightG: 0, cavities: 1, runnerWeightG: 0, shotWeightG: 0, cycleSec: 0, tonnage: 0, lines: [] };
  }
  const family = RESIN.find(([r]) => r.test(name))?.[1] ?? "abs", colour = COLOUR.find(([r]) => r.test(name))?.[1] ?? "mbBlack";
  const assembled = /\bASSY\b|ASSEBLY|SUB ASM/.test(name), chrome = family === "absPlating";

  const black = colour === "mbBlack";
  const resin: Mat = family === "abs" ? (black ? "absBlack" : "abs") : family === "pp" ? (black ? "ppBlack" : "pp") : family;
  const coloured = resin === "abs" || resin === "pp" || resin === "pom" || resin === "pcAbs"; // the others come ready coloured
  const partWeightG = round(((price * (assembled || chrome ? 0.25 : 0.5)) / (MATERIALS[resin] as { rate: number }).rate) * 1000);

  const cavities = step(partWeightG, [[6, 8], [16, 4], [60, 2], [Infinity, 1]]);
  const inMould = partWeightG * cavities;
  const runnerWeightG = Math.round(Math.max(2, inMould * step(inMould, [[100, 0.08], [400, 0.05], [Infinity, 0.03]])) * 2) / 2;
  const shotWeightG = inMould + runnerWeightG;
  const cycleSec = step(partWeightG, [[6, 25], [16, 30], [60, 38], [150, 45], [400, 55], [Infinity, 70]]);
  const tonnage = step(shotWeightG, [[40, 80], [90, 120], [180, 180], [350, 250], [600, 350], [Infinity, 450]]);

  const lines: Guess["lines"] = coloured
    ? [{ mat: resin, value: 97, stage: "MOULDING" }, { mat: colour, value: 3, stage: "MOULDING" }]
    : [{ mat: resin, value: 100, stage: "MOULDING" }];
  if (/FAN SHROUD$|BATTERY|TIMING COVER (FRONT|REAR)|HOUSING PLATE/.test(name)) lines.push({ mat: "insert", value: 4, stage: "MOULDING" });
  if (assembled) lines.push({ mat: "screw", value: 4, stage: "ASSEMBLY" });
  else if (partWeightG >= 60 && /BEZEL|BAZEL|FINISHER|FASCIA|INSTRUMENT|TRIM|PANEL|TOPPER|SHROUD|DASH|GRILL|NACELLE/.test(name) && family !== "ppGlass") lines.push({ mat: "clip", value: 4, stage: "ASSEMBLY" });
  if (partWeightG >= 16) lines.push(partWeightG < 200 ? { mat: "bag", value: 0.009, stage: "PACKING" } : { mat: "bagBig", value: 0.04, stage: "PACKING" });
  lines.push({ mat: "carton", value: 1 / step(partWeightG, [[6, 500], [16, 200], [60, 100], [150, 40], [400, 20], [Infinity, 10]]), stage: "PACKING" });

  const more = chrome ? " Chrome plating is done outside and isn't on this BOM." : assembled ? " It is an assembly: the PO doesn't name its child parts, so only the main moulding is here." : "";
  return { kind: "moulded", model, note: `Estimated from the PO's name and price. Check material, weights and mould.${more}`, partWeightG, cavities, runnerWeightG, shotWeightG, cycleSec, tonnage, lines };
}

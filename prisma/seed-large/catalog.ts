// The plant's masters for the large sample dataset: suppliers, customers, machines, bins, raw materials, 100 bought-out parts (BOPs),
// packaging, 1,100 finished products with their moulds and BOMs. Pure data, no database. Everything is derived from a seeded random
// generator, so the same plant comes out every time.
import type { ItemCategory } from "@prisma/client";
import { ceilTo, clamp, niceBox, pad, round, type Rng } from "./util";

export type BomKind = "RESIN" | "MASTERBATCH" | "REGRIND" | "BOP" | "PACKAGING";
export type Seg = "AUTOMOTIVE" | "NON_AUTOMOTIVE";

export interface SupplierDef { id: string; code: string; name: string; leadTimeDays: number }
export interface CustomerDef { id: string; code: string; name: string; segment: Seg; labelFormat: "OEM" | "GENERIC"; gstin: string; address: string; idx: number; vehiclePrefix: string; shipDays: number[] }
export interface MachineDef { id: string; code: string; name: string; tonnage: number }
export interface LocDef { id: string; code: string; rack: string; shelf: string; bin: string; type: "STAGING" | "STORAGE" }
export interface ItemDef {
  id: string; code: string; name: string; category: ItemCategory; uom: string; polymerGrade?: string; requiresCoa: boolean; maxRegrindPct?: number;
  hsnCode?: string; unitPrice?: number; shelfLifeDays?: number; stockTracked: boolean;
  minStock: number; maxStock: number; reorderPoint: number; safetyStock: number;
  suppliers: { supplier: SupplierDef; price: number }[]; // first is the preferred one
  step: number; moq: number; // purchase order rounding
  homeBin?: string; dailyUse: number;
}
export interface BomLineDef { item: ItemDef; kind: BomKind; pct?: number; qtyPerPart?: number }
export interface MouldDef {
  id: string; code: string; name: string; cavities: number; partG: number; runnerG: number; cycle: number; minTon: number;
  allowed: MachineDef[]; machine: MachineDef; openingShots: number; lifeShots: number; pmInterval: number; hot: boolean; prods: ProductDef[];
  isNew: boolean;
}
export interface ProductDef {
  idx: number; item: ItemDef; family: string; variant: string; mould: MouldDef; customer: CustomerDef; partG: number; boxQty: number; rej: number;
  bom: BomLineDef[]; cls: "ACTIVE" | "SLOW" | "DORMANT"; monthQty: number[]; // Jun..Jan, parts per month (0 = no order that month)
  fgBin: string; seg: Seg;
}

// ───────── naming helpers ─────────
let counter = 0;
const nid = (p: string) => `${p}${(++counter).toString(36).padStart(8, "0")}`;

// ───────── raw materials ─────────
interface RmRow { n: number; name: string; grade: string; price: number; regrind: number; coa: boolean; sup: string[] }
const RESINS: RmRow[] = [
  { n: 1, name: "PP Homopolymer", grade: "PP", price: 105, regrind: 20, coa: false, sup: ["A", "B"] },
  { n: 2, name: "PP Copolymer", grade: "PP", price: 112, regrind: 20, coa: false, sup: ["A", "B"] },
  { n: 3, name: "PP Impact Copolymer", grade: "PP", price: 118, regrind: 15, coa: true, sup: ["A", "B"] },
  { n: 4, name: "PP Talc-filled 20%", grade: "PP-TD20", price: 124, regrind: 15, coa: true, sup: ["A"] },
  { n: 5, name: "HDPE Injection Grade", grade: "HDPE", price: 108, regrind: 25, coa: false, sup: ["A", "B"] },
  { n: 6, name: "LDPE Injection Grade", grade: "LDPE", price: 112, regrind: 25, coa: false, sup: ["A", "B"] },
  { n: 7, name: "ABS General Purpose", grade: "ABS", price: 165, regrind: 15, coa: false, sup: ["C"] },
  { n: 8, name: "ABS High Impact", grade: "ABS", price: 178, regrind: 10, coa: true, sup: ["C"] },
  { n: 9, name: "PC-ABS Blend", grade: "PC-ABS", price: 240, regrind: 10, coa: true, sup: ["C"] },
  { n: 10, name: "PC Clear", grade: "PC", price: 262, regrind: 10, coa: true, sup: ["C"] },
  { n: 11, name: "PA6 Natural", grade: "PA6", price: 245, regrind: 15, coa: true, sup: ["D", "E"] },
  { n: 12, name: "PA6 Glass-filled 30%", grade: "PA6-GF30", price: 268, regrind: 10, coa: true, sup: ["D"] },
  { n: 13, name: "PA66 Natural", grade: "PA66", price: 330, regrind: 10, coa: true, sup: ["D", "E"] },
  { n: 14, name: "PA66 Glass-filled 30%", grade: "PA66-GF30", price: 345, regrind: 10, coa: true, sup: ["D"] },
  { n: 15, name: "POM Copolymer", grade: "POM", price: 215, regrind: 10, coa: true, sup: ["D", "E"] },
  { n: 16, name: "PBT Natural", grade: "PBT", price: 236, regrind: 10, coa: true, sup: ["D", "E"] },
  { n: 17, name: "PBT Glass-filled 30%", grade: "PBT-GF30", price: 258, regrind: 10, coa: true, sup: ["D"] },
  { n: 18, name: "PS General Purpose", grade: "PS", price: 118, regrind: 20, coa: false, sup: ["A", "B"] },
  { n: 19, name: "HIPS", grade: "HIPS", price: 128, regrind: 20, coa: false, sup: ["A", "B"] },
  { n: 20, name: "TPE Soft", grade: "TPE", price: 265, regrind: 10, coa: false, sup: ["E"] },
];
const COLOURS: { key: string; price: number; sup: string[] }[] = [
  { key: "Black", price: 285, sup: ["F", "G"] }, { key: "Grey", price: 300, sup: ["F", "G"] }, { key: "Beige", price: 330, sup: ["F"] },
  { key: "White", price: 310, sup: ["F", "G"] }, { key: "Blue", price: 420, sup: ["F"] }, { key: "Red", price: 440, sup: ["F"] },
  { key: "Green", price: 410, sup: ["F"] }, { key: "Yellow", price: 450, sup: ["F"] }, { key: "Orange", price: 445, sup: ["F"] },
]; // RM-21 .. RM-29

// ───────── bought-out parts: 100 of them ─────────
interface BopFam { key: string; label: string; sizes: string[]; lo: number; hi: number; sup: string; alt?: string }
const BOP_FAMILIES: BopFam[] = [
  { key: "BrassInsert", label: "Brass Insert", sizes: ["M3", "M4", "M5", "M6", "M8", "M10"], lo: 3, hi: 14, sup: "H" },
  { key: "SteelInsert", label: "Zinc Steel Insert", sizes: ["M4", "M5", "M6"], lo: 1.5, hi: 4, sup: "H" },
  { key: "TapScrew", label: "Self-Tapping Screw", sizes: ["3x10", "3x12", "4x14", "4x16", "4x20", "5x20", "5x25", "6x30"], lo: 0.4, hi: 1.8, sup: "H", alt: "J" },
  { key: "MachScrew", label: "Machine Screw", sizes: ["M4x12", "M5x16", "M6x20"], lo: 0.6, hi: 1.5, sup: "H" },
  { key: "HexNut", label: "Hex Nut", sizes: ["M4", "M5", "M6"], lo: 0.3, hi: 0.8, sup: "H" },
  { key: "Washer", label: "Flat Washer", sizes: ["M4", "M5", "M6"], lo: 0.1, hi: 0.3, sup: "H" },
  { key: "CompSpring", label: "Compression Spring", sizes: ["4mm", "6mm", "8mm", "10mm", "12mm", "16mm"], lo: 0.8, hi: 4, sup: "I" },
  { key: "TorsSpring", label: "Torsion Spring", sizes: ["8mm", "12mm"], lo: 2, hi: 5, sup: "I" },
  { key: "ORing", label: "Rubber O-Ring", sizes: ["10mm", "14mm", "20mm", "25mm", "32mm"], lo: 0.6, hi: 2.5, sup: "I" },
  { key: "Gasket", label: "Rubber Gasket", sizes: ["20mm", "28mm", "38mm", "50mm"], lo: 1, hi: 4, sup: "I" },
  { key: "CapLiner", label: "Foam Cap Liner", sizes: ["20mm", "24mm", "28mm", "38mm", "43mm"], lo: 0.15, hi: 0.5, sup: "I", alt: "J" },
  { key: "FoamPad", label: "Foam Pad", sizes: ["10x10mm", "20x20mm", "30x30mm"], lo: 0.3, hi: 1.2, sup: "I" },
  { key: "FeltPad", label: "Felt Pad", sizes: ["10mm", "20mm"], lo: 0.2, hi: 0.6, sup: "I" },
  { key: "SteelPin", label: "Steel Pin", sizes: ["2mm", "3mm", "4mm", "5mm"], lo: 0.5, hi: 1.5, sup: "H" },
  { key: "SteelShaft", label: "Steel Shaft", sizes: ["6mm", "8mm"], lo: 3, hi: 6, sup: "H" },
  { key: "MetalClip", label: "Spring Steel Clip", sizes: ["Small", "Medium", "Large"], lo: 1, hi: 3.5, sup: "J" },
  { key: "Circlip", label: "Retaining Ring", sizes: ["6mm", "8mm", "10mm", "12mm"], lo: 0.3, hi: 0.9, sup: "H" },
  { key: "Rivet", label: "Rivet", sizes: ["3mm", "4mm", "5mm"], lo: 0.3, hi: 0.7, sup: "H" },
  { key: "Bearing", label: "Miniature Bearing", sizes: ["6mm", "10mm"], lo: 6, hi: 14, sup: "H" },
  { key: "SteelBall", label: "Steel Ball", sizes: ["3mm", "4mm", "6mm"], lo: 0.2, hi: 0.8, sup: "H" },
  { key: "Magnet", label: "Magnet", sizes: ["6x2mm", "10x3mm"], lo: 2, hi: 6, sup: "J" },
  { key: "Label", label: "Barcode Label", sizes: ["40x20mm", "50x30mm", "60x40mm"], lo: 0.2, hi: 0.5, sup: "J" },
  { key: "Tape", label: "Double-Sided Tape Strip", sizes: ["10mm", "20mm"], lo: 0.3, hi: 0.9, sup: "J" },
  { key: "DipTube", label: "Dip Tube", sizes: ["150mm", "200mm", "250mm"], lo: 0.8, hi: 1.4, sup: "J" },
  { key: "Mesh", label: "Filter Mesh Disc", sizes: ["20mm", "30mm"], lo: 0.7, hi: 1.6, sup: "J" },
  { key: "ContactPin", label: "Brass Contact Pin", sizes: ["2mm", "3mm"], lo: 1.2, hi: 3, sup: "J", alt: "H" },
  { key: "Grommet", label: "Rubber Grommet", sizes: ["6mm", "8mm", "10mm"], lo: 0.4, hi: 1, sup: "I" },
  { key: "Bracket", label: "Metal Bracket", sizes: ["Small", "Large"], lo: 3, hi: 9, sup: "H" },
  { key: "Seal", label: "Silicone Seal", sizes: ["12mm", "18mm"], lo: 1, hi: 3, sup: "I" },
  { key: "Hologram", label: "Hologram Sticker", sizes: ["Standard"], lo: 0.4, hi: 0.8, sup: "J" },
  { key: "CableTie", label: "Cable Tie", sizes: ["100mm", "150mm", "200mm"], lo: 0.2, hi: 0.5, sup: "J" },
  { key: "Foil", label: "Induction Seal Foil Liner", sizes: ["28mm"], lo: 0.15, hi: 0.3, sup: "J" },
];

// ───────── finished-part families (one mould each) ─────────
interface Fam { name: string; quals: string[] | null; seg: "A" | "N"; rm: number; g: number; cav: number; bops: string[]; pk: "C" | "P" | ""; v: string; cat: string }
const F = (name: string, quals: string[] | null, seg: "A" | "N", rm: number, g: number, cav: number, bops: string[], pk: "C" | "P" | "", v: string, cat: string): Fam => ({ name, quals, seg, rm, g, cav, bops, pk, v, cat });

const GEN = ["White", "Black", "Blue", "Red", "Green", "Yellow", "Orange", "Grey", "Natural"];
const VAR: Record<string, string[]> = {
  A2: ["Black", "Grey"], A3: ["Black", "Dark Grey", "Beige"], A4: ["Black", "Dark Grey", "Light Grey", "Beige"],
  A6: ["Model P Black", "Model P Grey", "Model Q Black", "Model Q Grey", "Model R Black", "Model R Grey"],
  A8: ["Model P Black", "Model P Dark Grey", "Model P Light Grey", "Model P Beige", "Model Q Black", "Model Q Dark Grey", "Model Q Light Grey", "Model Q Beige"],
  G2: GEN.slice(0, 2), G3: GEN.slice(0, 3), G4: GEN.slice(0, 4), G5: GEN.slice(0, 5), G6: GEN.slice(0, 6), G8: GEN.slice(0, 8), G9: GEN,
  N1: ["Natural"], BK: ["Black"], NB: ["Natural", "Black"], C1: ["Clear"],
};

const AUTO_FAMS: Fam[] = [
  // interior
  F("Dashboard Vent Clip", null, "A", 4, 6, 4, [], "P", "A4", "a"),
  F("Air Vent Louver", ["Centre", "Side"], "A", 8, 16, 2, [], "P", "A6", "a"),
  F("Door Trim Clip", null, "A", 11, 3, 8, [], "P", "A3", "a"),
  F("Door Handle Cover", ["Front LH", "Front RH", "Rear LH", "Rear RH"], "A", 8, 44, 1, ["SteelPin:@:1"], "C", "A4", "a"),
  F("Glove Box Latch", null, "A", 15, 12, 2, ["CompSpring:6mm:1", "SteelPin:3mm:1"], "P", "A3", "a"),
  F("Cup Holder Insert", null, "A", 4, 48, 1, [], "C", "A4", "a"),
  F("Console Lid Hinge Cap", null, "A", 8, 9, 4, ["SteelPin:4mm:1"], "P", "A3", "a"),
  F("Seat Belt Guide", ["Upper", "Lower"], "A", 11, 18, 2, [], "P", "A3", "a"),
  F("Pillar Trim Clip", ["A-Pillar", "B-Pillar", "C-Pillar"], "A", 11, 4, 8, [], "P", "A3", "a"),
  F("Speaker Grille", ["Front Door", "Rear Door"], "A", 9, 24, 2, ["FoamPad:20x20mm:1"], "C", "A4", "a"),
  F("Sun Visor Clip", null, "A", 9, 7, 4, ["MetalClip:Small:1"], "P", "A3", "a"),
  F("Grab Handle Bracket", ["Left", "Right"], "A", 12, 28, 2, ["BrassInsert:M6:2"], "C", "A3", "a"),
  F("Seat Adjuster Knob", null, "A", 8, 22, 2, ["CompSpring:8mm:1"], "P", "A4", "a"),
  F("Instrument Cluster Bezel", null, "A", 9, 160, 1, ["TapScrew:3x10:4"], "C", "A3", "a"),
  F("Centre Console Cover", null, "A", 8, 210, 1, ["TapScrew:4x16:6"], "C", "A2", "a"),
  F("Parcel Shelf Clip", null, "A", 11, 5, 8, [], "P", "A3", "a"),
  F("Door Pocket Liner", ["Front", "Rear"], "A", 4, 120, 1, [], "C", "A3", "a"),
  F("Headrest Guide Sleeve", null, "A", 15, 10, 4, ["Circlip:10mm:1"], "P", "A3", "a"),
  F("Courtesy Lamp Housing", null, "A", 16, 14, 2, ["ContactPin:2mm:2"], "P", "A2", "a"),
  F("Switch Panel Bezel", ["Driver Side", "Centre"], "A", 9, 35, 2, ["TapScrew:3x12:2"], "C", "A4", "a"),
  // engine bay
  F("Coolant Reservoir Cap", null, "A", 13, 32, 2, ["ORing:32mm:1", "CompSpring:16mm:1"], "P", "A2", "a"),
  F("Wiring Harness Clip", ["Small", "Large"], "A", 14, 6, 8, [], "P", "A2", "a"),
  F("Cable Tie Holder", null, "A", 13, 4, 8, [], "P", "A2", "a"),
  F("Battery Terminal Cover", ["Positive", "Negative"], "A", 3, 20, 2, [], "P", "A2", "a"),
  F("Air Filter Housing Clip", null, "A", 12, 15, 4, ["Circlip:8mm:1"], "P", "A2", "a"),
  F("Fuse Box Cover", ["Small", "Large"], "A", 16, 95, 1, ["TapScrew:3x12:2"], "C", "A2", "a"),
  F("Sensor Housing", ["Type 1", "Type 2", "Type 3"], "A", 17, 18, 2, ["ContactPin:3mm:2", "ORing:14mm:1"], "P", "A2", "a"),
  F("Relay Holder", null, "A", 16, 26, 2, ["ContactPin:2mm:4"], "C", "A2", "a"),
  F("Connector Housing", ["2-Pin", "4-Pin", "6-Pin", "8-Pin"], "A", 17, 8, 4, ["ContactPin:2mm:2"], "P", "A3", "a"),
  F("Intake Manifold Cover Clip", null, "A", 14, 9, 4, [], "P", "A2", "a"),
  F("Hose Clamp Holder", null, "A", 13, 7, 4, ["SteelPin:3mm:1"], "P", "A2", "a"),
  F("Oil Cap", null, "A", 13, 38, 2, ["Gasket:38mm:1"], "P", "A2", "a"),
  F("Radiator Fan Shroud Clip", null, "A", 14, 11, 4, [], "P", "A2", "a"),
  // exterior
  F("Mirror Housing", ["LH", "RH"], "A", 8, 190, 1, ["SteelPin:5mm:2", "Bracket:Small:1"], "C", "A6", "a"),
  F("Bumper Clip", ["Front", "Rear"], "A", 11, 8, 8, ["MetalClip:Medium:1"], "P", "A3", "a"),
  F("Wheel Arch Liner Clip", null, "A", 4, 5, 8, [], "P", "A2", "a"),
  F("Number Plate Frame", ["Front", "Rear"], "A", 8, 120, 1, [], "C", "A3", "a"),
  F("Door Sill Cap", ["Front", "Rear"], "A", 4, 60, 1, [], "C", "A3", "a"),
  F("Licence Lamp Bezel", null, "A", 10, 48, 1, ["Seal:18mm:1"], "C", "C1", "a"),
  F("Tail Lamp Lens Housing", ["LH", "RH"], "A", 10, 140, 1, ["Gasket:50mm:1"], "C", "C1", "a"),
  F("Headlamp Reflector Bracket", ["LH", "RH"], "A", 17, 52, 1, ["BrassInsert:M5:2"], "C", "A2", "a"),
  F("Antenna Base", null, "A", 8, 45, 2, ["Gasket:28mm:1", "BrassInsert:M4:1"], "C", "A3", "a"),
  F("Roof Rail End Cap", ["Front", "Rear"], "A", 8, 26, 2, [], "P", "A3", "a"),
  F("Washer Nozzle Housing", null, "A", 15, 6, 4, ["SteelBall:3mm:1", "CompSpring:4mm:1"], "P", "A2", "a"),
  F("Wiper Arm Cap", null, "A", 11, 5, 4, [], "P", "A2", "a"),
  F("Fuel Door Hinge Bracket", null, "A", 12, 32, 2, ["SteelPin:4mm:1", "TorsSpring:8mm:1"], "C", "A2", "a"),
  F("Pedal Pad", ["Brake", "Clutch", "Accelerator"], "A", 20, 40, 2, [], "C", "A2", "a"),
  F("Gear Shift Boot Retainer", null, "A", 9, 55, 1, [], "C", "A3", "a"),
  F("Seat Back Panel Clip", null, "A", 11, 4, 8, [], "P", "A3", "a"),
  F("Fender Liner Retainer", null, "A", 3, 6, 8, [], "P", "A2", "a"),
  F("Trunk Lid Stopper", null, "A", 20, 14, 4, [], "P", "A2", "a"),
  F("Door Seal Retainer", ["Front", "Rear"], "A", 20, 16, 4, [], "P", "A3", "a"),
  F("Spoiler End Cap", ["LH", "RH"], "A", 8, 34, 2, ["TapScrew:3x12:2"], "C", "A3", "a"),
  F("Fog Lamp Bezel", ["LH", "RH"], "A", 9, 58, 1, ["TapScrew:3x10:3"], "C", "A3", "a"),
];

const NON_FAMS: Fam[] = [
  // bottle closures and dispensers
  F("Bottle Cap", ["24mm", "28mm", "38mm", "43mm"], "N", 2, 3, 16, ["CapLiner:@:1"], "P", "G8", "cl"),
  F("Flip-Top Cap", ["24mm", "28mm", "38mm"], "N", 2, 6, 8, ["CapLiner:@:1"], "P", "G6", "cl"),
  F("Tamper-Evident Cap", ["28mm", "38mm"], "N", 1, 5, 8, ["CapLiner:@:1"], "P", "G6", "cl"),
  F("Trigger Sprayer Body", null, "N", 2, 28, 2, ["CompSpring:8mm:1", "SteelBall:4mm:1", "DipTube:200mm:1", "ORing:14mm:1"], "P", "G4", "cl"),
  F("Pump Dispenser Head", ["Lotion", "Soap"], "N", 2, 22, 2, ["CompSpring:10mm:1", "SteelBall:6mm:1", "DipTube:150mm:1"], "P", "G4", "cl"),
  F("Screw Cap Jar Lid", ["50mm", "70mm", "90mm"], "N", 2, 12, 4, ["Gasket:@:1"], "P", "G6", "cl"),
  F("Jar Body", ["250ml", "500ml", "1L"], "N", 1, 38, 2, [], "C", "G4", "cl"),
  F("Spout Cap", null, "N", 5, 4, 8, [], "P", "G6", "cl"),
  F("Dropper Cap", null, "N", 2, 8, 4, ["ORing:10mm:1"], "P", "G4", "cl"),
  F("Child-Safe Cap", ["28mm", "38mm"], "N", 2, 9, 4, ["CapLiner:@:1"], "P", "G4", "cl"),
  F("Oil Can Nozzle", null, "N", 6, 10, 4, [], "P", "G4", "cl"),
  F("Sealed Pharma Cap", ["28mm"], "N", 1, 4, 16, ["CapLiner:28mm:1", "Foil:28mm:1"], "P", "G2", "med"),
  // household
  F("Bucket", ["10L", "15L", "20L"], "N", 5, 380, 1, ["Rivet:5mm:2"], "C", "G6", "hh"),
  F("Bucket Lid", ["10L", "15L", "20L"], "N", 5, 160, 1, [], "C", "G4", "hh"),
  F("Mug", ["250ml", "350ml", "500ml"], "N", 2, 48, 2, [], "C", "G8", "hh"),
  F("Storage Box", ["5L", "10L", "20L", "35L"], "N", 2, 320, 1, [], "C", "G5", "hh"),
  F("Storage Box Lid", ["5L", "10L", "20L", "35L"], "N", 2, 130, 1, [], "C", "G4", "hh"),
  F("Dustbin", ["5L", "10L", "25L"], "N", 5, 420, 1, [], "C", "G5", "hh"),
  F("Dustbin Lid", ["5L", "10L", "25L"], "N", 5, 190, 1, ["Rivet:4mm:2"], "C", "G5", "hh"),
  F("Clothes Hanger", null, "N", 2, 28, 2, [], "P", "G9", "hh"),
  F("Soap Case", null, "N", 7, 42, 2, [], "C", "G6", "hh"),
  F("Toothbrush Holder", null, "N", 7, 55, 2, ["Tape:20mm:1"], "C", "G6", "hh"),
  F("Laundry Basket", ["Small", "Large"], "N", 2, 520, 1, [], "C", "G6", "hh"),
  F("Plastic Stool", null, "N", 2, 1100, 1, [], "C", "G5", "hh"),
  F("Plastic Tray", ["Small", "Medium", "Large"], "N", 2, 150, 1, [], "C", "G6", "hh"),
  F("Water Jug", ["1L", "2L"], "N", 2, 190, 1, [], "C", "G4", "hh"),
  F("Kitchen Container", ["500ml", "1L", "2L"], "N", 2, 68, 2, [], "C", "G6", "hh"),
  F("Kitchen Container Lid", ["500ml", "1L", "2L"], "N", 2, 30, 4, [], "C", "G6", "hh"),
  F("Door Stopper", null, "N", 20, 18, 4, ["Magnet:10x3mm:1"], "P", "G4", "hh"),
  F("Curtain Ring", null, "N", 2, 6, 8, [], "P", "G6", "hh"),
  F("Wall Hook", ["Small", "Large"], "N", 7, 10, 4, ["TapScrew:4x20:2"], "P", "G4", "hh"),
  F("Spice Jar", ["100ml", "200ml"], "N", 18, 40, 2, [], "C", "C1", "hh"),
  F("Tumbler", ["200ml", "300ml"], "N", 18, 36, 2, [], "C", "C1", "hh"),
  // electrical and appliances
  F("Switch Plate", ["1 Module", "2 Module", "4 Module", "6 Module"], "N", 9, 35, 2, ["MachScrew:M4x12:2"], "C", "G3", "el"),
  F("Switch Rocker", null, "N", 9, 6, 8, ["TorsSpring:8mm:1"], "P", "G4", "el"),
  F("Socket Cover", ["5A", "15A"], "N", 9, 18, 4, ["BrassInsert:M4:2"], "P", "G3", "el"),
  F("Plug Top Housing", ["2-Pin", "3-Pin"], "N", 9, 30, 2, ["ContactPin:3mm:3"], "P", "G3", "el"),
  F("Extension Board Body", ["4-Way", "6-Way"], "N", 9, 160, 1, ["TapScrew:3x12:6", "ContactPin:2mm:4"], "C", "G3", "el"),
  F("Cable Clip", ["6mm", "8mm", "10mm"], "N", 2, 2, 16, [], "P", "G4", "el"),
  F("Cable Gland", ["M16", "M20", "M25"], "N", 11, 14, 4, ["ORing:@:1"], "P", "G3", "el"),
  F("Conduit Clip", ["20mm", "25mm"], "N", 2, 5, 8, [], "P", "G3", "el"),
  F("Tube Light End Cap", null, "N", 9, 12, 4, ["ContactPin:2mm:2"], "P", "G3", "el"),
  F("Lamp Holder Body", null, "N", 9, 32, 2, ["BrassInsert:M4:2", "ContactPin:3mm:2"], "P", "G3", "el"),
  F("Remote Control Housing", null, "N", 7, 62, 2, ["TapScrew:3x10:4"], "C", "G4", "el"),
  F("Charger Housing", null, "N", 9, 48, 2, ["TapScrew:3x10:4"], "C", "G3", "el"),
  F("Mixer Jar Lid", ["Small", "Large"], "N", 10, 42, 2, [], "C", "C1", "el"),
  F("Iron Handle", null, "N", 9, 88, 1, ["BrassInsert:M5:2"], "C", "G3", "el"),
  F("Fan Blade", ["3-Blade", "4-Blade"], "N", 7, 120, 1, ["BrassInsert:M6:1"], "C", "G4", "el"),
  F("Fan Motor Cover", null, "N", 7, 150, 1, [], "C", "G4", "el"),
  F("Switchgear Enclosure", ["Small", "Medium"], "N", 9, 260, 1, ["MachScrew:M5x16:4"], "C", "G3", "el"),
  F("LED Driver Casing", null, "N", 9, 70, 2, ["TapScrew:3x12:4"], "C", "G3", "el"),
  F("Doorbell Housing", null, "N", 7, 55, 2, ["Magnet:6x2mm:2"], "C", "G4", "el"),
  F("Grommet Bush Holder", null, "N", 2, 9, 4, ["Grommet:8mm:1"], "P", "G3", "el"),
  // toys
  F("Toy Car Body", ["Sedan", "Jeep", "Truck"], "N", 7, 65, 2, ["SteelPin:2mm:2"], "C", "G6", "toy"),
  F("Toy Wheel", ["Small", "Large"], "N", 7, 6, 8, ["SteelPin:2mm:1"], "P", "G6", "toy"),
  F("Building Block", ["2x2", "2x4", "2x8", "4x4"], "N", 7, 4, 8, [], "P", "G9", "toy"),
  F("Rattle Toy", null, "N", 2, 35, 2, ["SteelBall:4mm:3"], "C", "G6", "toy"),
  F("Puzzle Tile", null, "N", 2, 9, 8, [], "P", "G6", "toy"),
  // furniture
  F("Chair Leg Cap", ["Round 20mm", "Round 25mm", "Square 25mm"], "N", 20, 5, 8, [], "P", "G3", "hh"),
  F("Chair Armrest", null, "N", 2, 260, 1, ["BrassInsert:M6:2"], "C", "G4", "hh"),
  F("Drawer Handle", ["96mm", "128mm"], "N", 7, 32, 2, ["MachScrew:M4x12:2"], "C", "G4", "hh"),
  F("Drawer Roller", null, "N", 15, 6, 8, ["SteelPin:3mm:1"], "P", "NB", "hh"),
  F("Table Leg Cap", ["Round", "Square"], "N", 20, 7, 8, [], "P", "G3", "hh"),
  F("Wardrobe Hinge Cover", null, "N", 2, 4, 8, [], "P", "G4", "hh"),
  // agriculture
  F("Drip Emitter Body", ["2 LPH", "4 LPH", "8 LPH"], "N", 6, 5, 8, ["CompSpring:4mm:1"], "P", "G3", "ag"),
  F("Irrigation Connector", ["16mm", "20mm", "25mm"], "N", 5, 14, 4, ["ORing:@:1"], "P", "G3", "ag"),
  F("Sprinkler Nozzle", null, "N", 2, 11, 4, ["CompSpring:6mm:1"], "P", "G4", "ag"),
  F("Pipe Clamp", ["20mm", "32mm", "50mm"], "N", 2, 12, 4, ["MachScrew:M5x16:1"], "P", "G3", "ag"),
  F("Filter Housing", null, "N", 2, 180, 1, ["Mesh:30mm:1", "ORing:32mm:1"], "C", "G3", "ag"),
  F("Spray Gun Body", null, "N", 2, 95, 1, ["CompSpring:12mm:1", "SteelBall:6mm:1", "Seal:12mm:1"], "C", "G4", "ag"),
  // industrial
  F("Gear", ["20T", "30T", "40T"], "N", 15, 9, 4, [], "P", "NB", "ind"),
  F("Roller Wheel", ["30mm", "40mm", "50mm"], "N", 13, 28, 2, ["Bearing:@:1"], "P", "NB", "ind"),
  F("Bearing Cage", null, "N", 14, 3, 16, [], "P", "N1", "ind"),
  F("Spacer Block", ["10mm", "20mm"], "N", 2, 15, 4, [], "P", "G3", "ind"),
  F("Fan Guard", ["Small", "Large"], "N", 2, 210, 1, [], "C", "G3", "ind"),
  F("Machine Knob", ["M6", "M8", "M10"], "N", 7, 16, 4, ["BrassInsert:@:1"], "P", "G4", "ind"),
  F("Cover Plate", null, "N", 9, 85, 1, ["MachScrew:M4x12:4", "Gasket:50mm:1"], "C", "G3", "ind"),
  F("Handwheel", ["80mm", "100mm"], "N", 13, 70, 1, ["BrassInsert:M8:1"], "C", "G2", "ind"),
  F("Cable Duct Cover", ["25mm", "40mm"], "N", 6, 55, 1, [], "C", "G3", "ind"),
  // packaging
  F("Crate", ["600x400x200", "600x400x300", "400x300x200"], "N", 5, 1200, 1, [], "", "G3", "pk"),
  F("Pallet Corner Protector", null, "N", 2, 45, 2, [], "C", "G3", "pk"),
  F("Container", ["1L", "2L", "5L"], "N", 5, 60, 2, [], "C", "G4", "pk"),
  F("Container Lid", ["1L", "2L", "5L"], "N", 5, 25, 4, [], "C", "G4", "pk"),
  // medical
  F("Syringe Barrel", ["2ml", "5ml", "10ml"], "N", 1, 3, 16, [], "P", "N1", "med"),
  F("Syringe Plunger", ["2ml", "5ml", "10ml"], "N", 1, 2, 16, [], "P", "N1", "med"),
  F("IV Drip Chamber Cap", null, "N", 1, 4, 16, [], "P", "N1", "med"),
  F("Pill Box", ["7-Day", "14-Day"], "N", 2, 70, 2, [], "C", "G6", "med"),
  F("Specimen Container", ["30ml", "60ml", "120ml"], "N", 1, 12, 8, [], "P", "N1", "med"),
  F("Specimen Container Cap", ["30ml", "60ml", "120ml"], "N", 1, 4, 16, [], "P", "N1", "med"),
  F("Medicine Measuring Cup", ["15ml", "30ml"], "N", 18, 4, 16, [], "P", "C1", "med"),
  // more household, stationery and garden
  F("Funnel", ["Small", "Large"], "N", 2, 35, 2, [], "C", "G6", "hh"),
  F("Soap Dispenser Body", null, "N", 2, 85, 2, [], "C", "G6", "hh"),
  F("Flower Pot", ["4 inch", "6 inch", "8 inch"], "N", 2, 95, 1, [], "C", "G6", "ag"),
  F("Pot Saucer", ["4 inch", "6 inch", "8 inch"], "N", 2, 45, 2, [], "C", "G6", "ag"),
  F("Cutlery Tray", null, "N", 2, 210, 1, [], "C", "G4", "hh"),
  F("Napkin Holder", null, "N", 7, 75, 2, [], "C", "G6", "hh"),
  F("Ice Tray", null, "N", 2, 95, 2, [], "C", "G6", "hh"),
  F("Pen Barrel", ["Standard", "Slim"], "N", 7, 6, 8, ["CompSpring:4mm:1"], "P", "G9", "hh"),
  F("Pencil Box", null, "N", 2, 110, 1, [], "C", "G6", "toy"),
  F("Lunch Box", ["Small", "Large"], "N", 2, 170, 1, ["Gasket:50mm:1"], "C", "G6", "hh"),
  F("Comb", null, "N", 19, 18, 4, [], "P", "G6", "hh"),
  F("Shampoo Bottle Cap", ["28mm", "38mm"], "N", 2, 8, 8, ["CapLiner:@:1"], "P", "G6", "cl"),
  F("Garden Hose Connector", ["1/2 inch", "3/4 inch"], "N", 2, 24, 4, ["ORing:@:1"], "P", "G4", "ag"),
  F("Safety Helmet Buckle", null, "N", 11, 15, 4, ["SteelPin:3mm:1"], "P", "G6", "ind"),
  F("Cable Reel Drum", ["Small", "Large"], "N", 2, 310, 1, ["Rivet:5mm:2"], "C", "G3", "el"),
];


// Extra bought-out parts on particular moulds ("Family|qualifier" or just "Family"), so that every one of the 100 BOPs is used somewhere.
const EXTRA: Record<string, string[]> = {
  "Charger Housing": ["BrassInsert:M3:2"],
  "Drawer Handle|96mm": ["SteelInsert:M4:2"], "Drawer Handle|128mm": ["SteelInsert:M5:2"], "Chair Armrest": ["SteelInsert:M6:2"],
  "Iron Handle": ["TapScrew:4x14:2"], "Cable Reel Drum|Small": ["TapScrew:5x20:4", "CableTie:100mm:1"], "Cable Reel Drum|Large": ["TapScrew:5x25:4"],
  "Switchgear Enclosure|Medium": ["TapScrew:6x30:4"], "Fan Guard|Large": ["MachScrew:M6x20:4"],
  "Pipe Clamp|20mm": ["HexNut:M4:1", "Washer:M4:1"], "Pipe Clamp|32mm": ["HexNut:M5:1", "Washer:M5:1"], "Pipe Clamp|50mm": ["HexNut:M6:1", "Washer:M6:1"],
  "Wardrobe Hinge Cover": ["TorsSpring:12mm:1"], "Oil Can Nozzle": ["Gasket:20mm:1"], "Dropper Cap": ["CapLiner:20mm:1"],
  "Remote Control Housing": ["FoamPad:10x10mm:2"], "Door Pocket Liner|Rear": ["FoamPad:30x30mm:1"],
  "Soap Case": ["FeltPad:10mm:4"], "Toothbrush Holder": ["FeltPad:20mm:2"],
  "Toy Wheel|Small": ["SteelShaft:6mm:1"], "Toy Wheel|Large": ["SteelShaft:8mm:1"],
  "Bumper Clip|Rear": ["MetalClip:Large:1"], "Drawer Roller": ["Circlip:6mm:1"], "Roller Wheel|50mm": ["Circlip:12mm:2"], "Wall Hook|Small": ["Rivet:3mm:2"],
  "Instrument Cluster Bezel": ["Label:40x20mm:1"], "Centre Console Cover": ["Label:50x30mm:1"], "Mirror Housing": ["Label:60x40mm:1"],
  "Switch Panel Bezel|Centre": ["Tape:10mm:1"], "Spray Gun Body": ["DipTube:250mm:1"], "Sprinkler Nozzle": ["Mesh:20mm:1"],
  "Cable Gland|M16": ["Grommet:6mm:1"], "Cable Gland|M25": ["Grommet:10mm:1"], "Tail Lamp Lens Housing|LH": ["Bracket:Large:1"],
  "Sealed Pharma Cap": ["Hologram:Standard:1"], "Extension Board Body|4-Way": ["CableTie:150mm:1"], "Extension Board Body|6-Way": ["CableTie:200mm:1"],
};

const HSN: Record<string, string> = { a: "8708", cl: "3923", hh: "3924", el: "8536", toy: "9503", ag: "8424", med: "9018", ind: "3926", pk: "3923" };

const CTN_SIZES = ["200x150x100", "250x200x150", "300x200x150", "300x250x200", "350x250x200", "400x300x200", "400x300x250", "450x300x300", "500x350x300", "600x400x300", "600x400x400", "750x500x400"];
const CTN_KG = [0.4, 0.8, 1.5, 2.5, 3.5, 5, 6.5, 8, 10, 12, 15]; // largest content weight each carton size (index 11 takes anything above)
const PB_SIZES = ["100x150", "150x200", "200x250", "250x350", "300x400", "400x600"];

export interface Masters {
  suppliers: SupplierDef[]; customers: CustomerDef[]; machines: MachineDef[]; locations: LocDef[];
  items: ItemDef[]; rm: ItemDef[]; mb: ItemDef[]; rg: Map<string, ItemDef>; bop: ItemDef[]; ctn: ItemDef[]; pb: ItemDef[]; crt: ItemDef[];
  moulds: MouldDef[]; products: ProductDef[]; supplierByCode: Map<string, SupplierDef>;
  staging: LocDef[]; locByCode: Map<string, LocDef>;
}

const MONTHS = 8; // Jun .. Jan

export function buildMasters(rng: Rng): Masters {
  // ── suppliers ──
  const sdef: [string, string, number][] = [
    ["A", "PP and PE resins", 7], ["B", "PP and PE resins, second source", 10], ["C", "ABS and PC resins", 14], ["D", "Nylon, POM and PBT resins", 21],
    ["E", "Engineering resins, second source, TPE", 15], ["F", "Colour masterbatch", 5], ["G", "Colour masterbatch, second source", 8],
    ["H", "Inserts, screws and pins", 10], ["I", "Springs, rubber and foam parts", 8], ["J", "Labels, clips, magnets and small parts", 6],
    ["K", "Cartons", 5], ["L", "Polybags", 4],
  ];
  const suppliers: SupplierDef[] = sdef.map(([c, d, lead]) => ({ id: nid("sup"), code: `SUP-${c}`, name: `Supplier ${c} (${d})`, leadTimeDays: lead }));
  const supplierByCode = new Map(suppliers.map((s) => [s.code.slice(4), s]));

  // ── customers ──
  const cdef: [string, Seg, string, string, string, number[]][] = [
    ["A", "AUTOMOTIVE", "Chakan, Pune", "27", "MH12", [1, 2, 3, 4, 5, 6]], ["B", "AUTOMOTIVE", "Manesar, Haryana", "06", "HR26", [1, 2, 3, 4, 5, 6]],
    ["C", "AUTOMOTIVE", "Oragadam, Chennai", "33", "TN09", [1, 3, 5, 6]], ["D", "AUTOMOTIVE", "Sanand, Gujarat", "24", "GJ01", [1, 3, 5, 6]],
    ["E", "AUTOMOTIVE", "Hosur, Tamil Nadu", "33", "TN70", [2, 4, 6]], ["F", "NON_AUTOMOTIVE", "Vasai, Mumbai", "27", "MH04", [1, 4]],
    ["G", "NON_AUTOMOTIVE", "Okhla, Delhi", "07", "DL1C", [2, 5]], ["H", "NON_AUTOMOTIVE", "Vatva, Ahmedabad", "24", "GJ01", [3, 6]],
    ["I", "NON_AUTOMOTIVE", "Peenya, Bengaluru", "29", "KA01", [1, 3, 5]], ["J", "NON_AUTOMOTIVE", "Howrah, Kolkata", "19", "WB02", [2, 4]],
    ["K", "NON_AUTOMOTIVE", "Jeedimetla, Hyderabad", "36", "TS09", [3, 6]], ["L", "NON_AUTOMOTIVE", "Sitapura, Jaipur", "08", "RJ14", [1, 4]],
  ];
  const customers: CustomerDef[] = cdef.map(([c, segment, address, st, plate, days], i) => ({
    id: nid("cus"), code: `CUS-${c}`, name: `Customer ${c}`, segment, labelFormat: segment === "AUTOMOTIVE" ? "OEM" : "GENERIC",
    gstin: `${st}AAAC${c}0000A1Z${i % 9 + 1}`, address, idx: i, vehiclePrefix: plate, shipDays: days,
  }));

  // ── machines ──
  const tons = [50, 50, 80, 80, 90, 90, 110, 110, 130, 130, 150, 150, 180, 180, 220, 220, 260, 280, 350, 350, 450, 550, 650, 850];
  const machines: MachineDef[] = tons.map((t, i) => ({ id: nid("mac"), code: `M-${pad(i + 1, 2)}`, name: `Machine ${pad(i + 1, 2)} (${t} ton)`, tonnage: t }));

  // ── bins ──
  const locations: LocDef[] = [];
  const addLoc = (rack: string, shelves: number, bins: number, type: "STAGING" | "STORAGE") => {
    for (let s = 1; s <= shelves; s++) for (let b = 1; b <= bins; b++) locations.push({ id: nid("loc"), code: `${rack}-${pad(s, 2)}-${pad(b, 2)}`, rack, shelf: pad(s, 2), bin: pad(b, 2), type });
  };
  locations.push({ id: nid("loc"), code: "STG-01", rack: "STG", shelf: "01", bin: "01", type: "STAGING" });
  locations.push({ id: nid("loc"), code: "STG-02", rack: "STG", shelf: "01", bin: "02", type: "STAGING" });
  for (const r of ["R1", "R2", "R3", "R4"]) addLoc(r, 4, 4, "STORAGE");
  for (const r of ["B1", "B2"]) addLoc(r, 4, 6, "STORAGE");
  for (const r of ["P1", "P2"]) addLoc(r, 3, 4, "STORAGE");
  addLoc("G1", 3, 6, "STORAGE");
  for (let r = 1; r <= 8; r++) addLoc(`F${r}`, 5, 6, "STORAGE");
  const locByCode = new Map(locations.map((l) => [l.code, l]));
  const binsOf = (rack: string) => locations.filter((l) => l.rack === rack).map((l) => l.code);
  const rmBins = [...binsOf("R1"), ...binsOf("R2")];
  const mbBins = binsOf("R3");
  const bopBins = [...binsOf("B1"), ...binsOf("B2")];
  const pkBins = [...binsOf("P1"), ...binsOf("P2")];
  const rgBins = binsOf("G1");
  const fgBins = locations.filter((l) => l.rack.startsWith("F")).map((l) => l.code);

  // ── items ──
  const items: ItemDef[] = [];
  const mkItem = (p: Partial<ItemDef> & Pick<ItemDef, "code" | "name" | "category">): ItemDef => {
    const it: ItemDef = {
      id: nid("itm"), uom: "KG", requiresCoa: false, stockTracked: false, minStock: 0, maxStock: 0, reorderPoint: 0, safetyStock: 0,
      suppliers: [], step: 1, moq: 1, dailyUse: 0, ...p,
    };
    items.push(it);
    return it;
  };

  const rm: ItemDef[] = [];
  for (const r of RESINS) {
    rm.push(mkItem({
      code: `RM-${r.n}`, name: `RM-${r.n} ${r.name}`, category: "RM_RESIN", polymerGrade: r.grade, requiresCoa: r.coa, maxRegrindPct: r.regrind,
      suppliers: r.sup.map((c, k) => ({ supplier: supplierByCode.get(c)!, price: round(r.price * (k === 0 ? 1 : 1.03), 2) })), step: 25, moq: 1000,
      homeBin: rmBins[r.n - 1],
    }));
  }
  const mb: ItemDef[] = [];
  COLOURS.forEach((c, i) => {
    mb.push(mkItem({
      code: `RM-${21 + i}`, name: `RM-${21 + i} Masterbatch ${c.key}`, category: "RM_MASTERBATCH", shelfLifeDays: 540,
      suppliers: c.sup.map((s, k) => ({ supplier: supplierByCode.get(s)!, price: round(c.price * (k === 0 ? 1 : 1.04), 2) })), step: 25, moq: 200, homeBin: mbBins[i],
    }));
  });
  const rg = new Map<string, ItemDef>();
  const grades = [...new Set(RESINS.map((r) => r.grade))];
  grades.forEach((g, i) => {
    rg.set(g, mkItem({ code: `RG-${g}`, name: `Regrind ${g}`, category: "REGRIND", polymerGrade: g, homeBin: rgBins[i] }));
  });

  // 100 bought-out parts
  const bop: ItemDef[] = [];
  const bopIdx = new Map<string, ItemDef>();
  let bn = 0;
  for (const f of BOP_FAMILIES) {
    for (const size of f.sizes) {
      bn++;
      const base = round(f.lo + (f.hi - f.lo) * rng.next(), 2);
      const sups = [f.sup, ...(f.alt ? [f.alt] : [])].map((c, k) => ({ supplier: supplierByCode.get(c)!, price: round(base * (k === 0 ? 1 : 1.06), 2) }));
      const it = mkItem({
        code: `BOP-${bn}`, name: `BOP-${bn} ${f.label} ${size === "Standard" ? "" : size}`.trim(), category: "BOP", uom: "NOS", suppliers: sups,
        step: 500, moq: 2000, homeBin: bopBins[Math.floor((bn - 1) / 2.1)],
      });
      bop.push(it);
      bopIdx.set(`${f.key}:${size}`, it);
    }
  }
  if (bop.length !== 100) throw new Error(`Expected 100 BOPs, built ${bop.length}`);

  const ctn = CTN_SIZES.map((s, i) => mkItem({
    code: `CTN-${i + 1}`, name: `CTN-${i + 1} Carton 5-ply ${s} mm`, category: "PACKAGING", uom: "NOS", step: 100, moq: 500, homeBin: pkBins[i],
    suppliers: [{ supplier: supplierByCode.get("K")!, price: round(9 + i * 3.4 + rng.next() * 2, 2) }],
  }));
  const pb = PB_SIZES.map((s, i) => mkItem({
    code: `PB-${i + 1}`, name: `PB-${i + 1} Polybag ${s} mm`, category: "PACKAGING", uom: "NOS", step: 1000, moq: 5000, homeBin: pkBins[12 + i],
    suppliers: [{ supplier: supplierByCode.get("L")!, price: round(0.4 + i * 0.35 + rng.next() * 0.2, 2) }],
  }));
  const crt = [
    mkItem({ code: "CRT-1", name: "CRT-1 Plastic Crate 600x400 (returnable)", category: "RETURNABLE", uom: "NOS" }),
    mkItem({ code: "CRT-2", name: "CRT-2 Collapsible Crate 600x400 (returnable)", category: "RETURNABLE", uom: "NOS" }),
    mkItem({ code: "CRT-3", name: "CRT-3 Pallet 1200x1000 (returnable)", category: "RETURNABLE", uom: "NOS" }),
    mkItem({ code: "CRT-4", name: "CRT-4 OEM Trolley (returnable)", category: "RETURNABLE", uom: "NOS" }),
  ];

  // ── families → moulds → products ──
  const bopFor = (spec: string, qual: string | null, qi: number) => {
    const [key, sz, qtyS] = spec.split(":");
    const fam = BOP_FAMILIES.find((f) => f.key === key);
    if (!fam) throw new Error(`Unknown BOP family ${key}`);
    let size = sz;
    if (sz === "@") size = qual && fam.sizes.includes(qual) ? qual : fam.sizes[qi % fam.sizes.length];
    const it = bopIdx.get(`${key}:${size}`);
    if (!it) throw new Error(`Unknown BOP ${key}:${size}`);
    return { item: it, qty: Number(qtyS) };
  };
  const colourMb = (variant: string): ItemDef | null => {
    if (/Natural|Clear/.test(variant)) return null;
    const key = /Grey/.test(variant) ? "Grey" : COLOURS.find((c) => variant.includes(c.key))?.key;
    const i = COLOURS.findIndex((c) => c.key === key);
    return i >= 0 ? mb[i] : null;
  };

  // customers by segment, weighted
  const autoCust = customers.filter((c) => c.segment === "AUTOMOTIVE");
  const nonCust = customers.filter((c) => c.segment === "NON_AUTOMOTIVE");
  const autoW = [30, 25, 20, 15, 10], nonW = [18, 16, 15, 14, 13, 13, 11];
  const wpick = (list: CustomerDef[], w: number[]) => {
    const tot = w.slice(0, list.length).reduce((a, b) => a + b, 0);
    let x = rng.next() * tot;
    for (let i = 0; i < list.length; i++) { x -= w[i]; if (x <= 0) return list[i]; }
    return list[list.length - 1];
  };

  const moulds: MouldDef[] = [];
  const products: ProductDef[] = [];
  const machineLoad = new Map<string, number>(machines.map((m) => [m.id, 0]));
  const mouldMachines = (minTon: number) => {
    const ok = machines.filter((m) => m.tonnage >= minTon && m.tonnage <= minTon * 2 + 60);
    return ok.length ? ok : machines.filter((m) => m.tonnage >= minTon).slice(0, 3);
  };

  let pIdx = 0;
  const allFams = [...AUTO_FAMS, ...NON_FAMS];
  // expand each family into (family, qualifier) moulds
  type Slot = { fam: Fam; qual: string | null; qi: number };
  const slots: Slot[] = [];
  for (const fam of allFams) {
    const quals = fam.quals ?? [null];
    quals.forEach((q, qi) => slots.push({ fam, qual: q, qi }));
  }
  const total = slots.reduce((s, x) => s + VAR[x.fam.v].length, 0);
  if (total < 1100) throw new Error(`Catalogue only makes ${total} products; add families`);
  let excess = total - 1100; // trimmed from the last moulds' variants so exactly 1,100 remain

  slots.forEach((slot, si) => {
    const { fam, qual, qi } = slot;
    const baseVars = VAR[fam.v];
    let nVars = baseVars.length;
    // trim from the end of the list
    const remainingSlots = slots.length - si - 1;
    void remainingSlots;
    const tail = slots.length - si <= 40; // only the last few moulds lose variants
    if (excess > 0 && tail) { const cut = Math.min(excess, nVars - 1); nVars -= cut; excess -= cut; }
    const variants = baseVars.slice(0, nVars);

    const g = round(fam.g * (1 + 0.3 * qi), fam.g < 10 ? 1 : 0);
    const seg: Seg = fam.seg === "A" ? "AUTOMOTIVE" : "NON_AUTOMOTIVE";
    const shotW = g * fam.cav;
    const hot = fam.cav <= 4 && rng.chance(fam.seg === "A" ? 0.5 : 0.3);
    const runnerG = hot ? 0 : round(Math.max(0.6, shotW * rng.between(0.08, 0.22)), 1);
    const cycle = round((9 + 2.4 * Math.sqrt(g)) * rng.between(0.92, 1.1), 1);
    const minTon = clamp(Math.round((30 + 0.5 * (shotW + runnerG)) / 10) * 10, 50, 800);
    const allowed = mouldMachines(minTon);
    const machine = allowed.reduce((best, m) => ((machineLoad.get(m.id) ?? 0) < (machineLoad.get(best.id) ?? 0) ? m : best), allowed[0]);
    machineLoad.set(machine.id, (machineLoad.get(machine.id) ?? 0) + 1);
    const isNew = rng.chance(0.06);
    const mouldCode = `MD-${pad(moulds.length + 1, 3)}`;
    const mould: MouldDef = {
      id: nid("mld"), code: mouldCode, name: `${fam.name}${qual ? " " + qual : ""} mould`, cavities: fam.cav, partG: g, runnerG, cycle, minTon, allowed, machine,
      openingShots: isNew ? 0 : rng.int(0, 600) * 1000, lifeShots: rng.pick([1_000_000, 1_500_000, 2_000_000]),
      pmInterval: g > 150 ? 30_000 : rng.pick([50_000, 50_000, 100_000]), hot, prods: [], isNew,
    };
    mould.openingShots = Math.min(mould.openingShots, Math.round(mould.lifeShots * 0.7));
    moulds.push(mould);

    const resin = rm[fam.rm - 1];
    const pctLimit = resin.maxRegrindPct ?? 0;
    const customer = seg === "AUTOMOTIVE" ? wpick(autoCust, autoW) : wpick(nonCust, nonW);
    const bopSpecs = [...fam.bops, ...(EXTRA[fam.name] ?? []), ...(qual ? EXTRA[`${fam.name}|${qual}`] ?? [] : [])].map((s) => bopFor(s, qual, qi));
    const boxQty = niceBox(Math.max(1, Math.floor((fam.cat === "pk" ? 6000 : 9000) / g)));
    const rej = round(seg === "AUTOMOTIVE" ? rng.between(0.008, 0.022) : rng.between(0.015, 0.04), 4);

    // packaging for this family
    const boxKg = (boxQty * g) / 1000;
    const ci = CTN_KG.findIndex((k) => boxKg <= k);
    const carton = fam.pk ? ctn[ci === -1 ? 11 : ci] : null;
    const pbIdx = g < 3 ? 0 : g < 8 ? 1 : g < 20 ? 2 : g < 60 ? 3 : g < 200 ? 4 : 5;
    const polyN = g < 10 ? 50 : g < 25 ? 25 : g < 40 ? 10 : 5;
    const polybag = fam.pk === "P" ? pb[pbIdx] : null;

    const noRegrind = fam.cat === "med" || fam.rm === 10 || /Clear/.test(fam.v);
    const regrindItem = rg.get(resin.polymerGrade!)!;

    variants.forEach((variant, vi) => {
      pIdx++;
      const mbItem = colourMb(variant);
      const mbPct = mbItem ? (seg === "AUTOMOTIVE" ? 3 : 2) : 0;
      let rgPct = 0;
      if (!noRegrind && pctLimit > 0) {
        rgPct = seg === "AUTOMOTIVE" ? (rng.chance(0.5) ? Math.min(pctLimit, 10) * (rng.chance(0.5) ? 1 : 0.5) : 0) : Math.round(pctLimit * rng.between(0.4, 1));
        rgPct = Math.round(rgPct);
      }
      const bom: BomLineDef[] = [{ item: resin, kind: "RESIN", pct: 100 - mbPct - rgPct }];
      if (mbItem) bom.push({ item: mbItem, kind: "MASTERBATCH", pct: mbPct });
      if (rgPct > 0) bom.push({ item: regrindItem, kind: "REGRIND", pct: rgPct });
      for (const b of bopSpecs) bom.push({ item: b.item, kind: "BOP", qtyPerPart: b.qty });
      if (carton) bom.push({ item: carton, kind: "PACKAGING", qtyPerPart: round(1 / boxQty, 4) });
      if (polybag) bom.push({ item: polybag, kind: "PACKAGING", qtyPerPart: round(1 / polyN, 4) });

      // selling price: material + moulding cost + margin
      const matCost = (g / 1000) * resin.suppliers[0].price * 1.02 + bopSpecs.reduce((s, b) => s + b.item.suppliers[0].price * b.qty, 0);
      const packCost = (carton ? carton.suppliers[0].price / boxQty : 0) + (polybag ? polybag.suppliers[0].price / polyN : 0);
      const conv = (cycle * ((400 + machine.tonnage * 6) / 3600)) / fam.cav;
      const price = round((matCost + packCost + conv) * (seg === "AUTOMOTIVE" ? 1.16 : 1.22), 2);

      const variantLabel = variant;
      const fgName = `${fam.name}${qual ? " " + qual : ""} - ${variantLabel}`;
      const item = mkItem({
        code: `PRD-${pad(pIdx, 4)}`, name: fgName, category: "FG", uom: "NOS", polymerGrade: resin.polymerGrade, hsnCode: HSN[fam.cat], unitPrice: price,
      });

      // demand class
      const r = rng.next();
      const cls: ProductDef["cls"] = r < 0.64 ? "ACTIVE" : r < 0.86 ? "SLOW" : "DORMANT";
      const prod: ProductDef = {
        idx: pIdx, item, family: `${fam.name}${qual ? " " + qual : ""}`, variant: variantLabel, mould, customer, partG: g, boxQty, rej, bom, cls,
        monthQty: new Array(MONTHS).fill(0), fgBin: fgBins[(pIdx - 1) % fgBins.length], seg,
      };
      products.push(prod);
      mould.prods.push(prod);
      void vi;
    });
  });
  if (products.length !== 1100) throw new Error(`Built ${products.length} products, expected 1100`);

  return { suppliers, customers, machines, locations, items, rm, mb, rg, bop, ctn, pb, crt, moulds, products, supplierByCode, staging: locations.filter((l) => l.type === "STAGING"), locByCode };
}

// ───────── demand plan: how many parts each customer wants each month ─────────
export const UTILISATION = 0.52; // share of machine shifts the monthly demand needs
const NET_MIN = 400; // productive minutes in an 8-hour shift

export const shiftOutput = (p: ProductDef) => Math.floor((NET_MIN * 60) / p.mould.cycle) * p.mould.cavities * (1 - p.rej);

export function planDemand(m: Masters, rng: Rng) {
  const SEASON_AUTO = [1.0, 1.0, 1.02, 0.97, 1.05, 1.08, 0.98, 1.0];
  const SEASON_NON = [0.95, 1.0, 1.05, 1.1, 1.25, 1.3, 1.1, 1.0];
  const raw: { p: ProductDef; s: number[] }[] = [];
  for (const p of m.products) {
    const s = new Array(MONTHS).fill(0);
    if (p.cls === "ACTIVE") {
      const base = Math.exp(rng.gauss() * 0.7) * 1.2; // shifts per month
      let from = 0, to = MONTHS - 2;
      if (rng.chance(0.14)) from = rng.int(1, 4); // launched during the period
      if (rng.chance(0.07)) to = rng.int(3, 5); // phased out
      for (let k = from; k <= Math.min(to, MONTHS - 1); k++) s[k] = base * rng.between(0.85, 1.15) * (p.seg === "AUTOMOTIVE" ? SEASON_AUTO : SEASON_NON)[k];
      s[MONTHS - 1] = to >= MONTHS - 2 ? base * rng.between(0.8, 1.2) : 0; // tentative next month
    } else if (p.cls === "SLOW") {
      const base = rng.between(0.25, 0.7);
      for (let k = 0; k < MONTHS - 1; k++) if (rng.chance(0.3)) s[k] = base * rng.between(0.7, 1.3);
    }
    raw.push({ p, s });
  }
  // scale so the average month needs about UTILISATION of all machine shifts (3 shifts x 25 days, less 12% for stops and changeovers)
  const capacity = m.machines.length * 3 * 25 * 0.88;
  const monthsFull = MONTHS - 2;
  const avgShifts = raw.reduce((t, r) => t + r.s.slice(0, monthsFull).reduce((a, b) => a + b, 0), 0) / monthsFull;
  const scale = (UTILISATION * capacity) / avgShifts;
  for (const { p, s } of raw) {
    p.monthQty = s.map((x) => (x > 0 ? Math.max(p.boxQty, Math.round((x * scale * shiftOutput(p)) / p.boxQty) * p.boxQty) : 0));
  }
}

// ───────── stock policy for purchased items, from the demand plan ─────────
export function planStockPolicy(m: Masters, rng: Rng) {
  const use = new Map<string, number>(); // per month
  const add = (id: string, q: number) => use.set(id, (use.get(id) ?? 0) + q);
  for (const p of m.products) {
    const q = p.monthQty.slice(0, 6).reduce((a, b) => a + b, 0) / 6 || 0; // average of the first six months
    if (q <= 0) continue;
    const shotKg = (p.mould.cavities * p.partG + p.mould.runnerG) / 1000;
    const kgPerGood = (shotKg / p.mould.cavities) / (1 - p.rej);
    for (const l of p.bom) {
      if (l.kind === "RESIN" || l.kind === "MASTERBATCH" || l.kind === "REGRIND") add(l.item.id, q * kgPerGood * (l.pct! / 100));
      else if (l.kind === "BOP") add(l.item.id, q * l.qtyPerPart! / (1 - p.rej));
      else add(l.item.id, q * l.qtyPerPart!);
    }
  }
  for (const it of m.items) {
    if (!["RM_RESIN", "RM_MASTERBATCH", "BOP", "PACKAGING"].includes(it.category)) continue;
    const monthly = use.get(it.id) ?? 0;
    it.dailyUse = monthly / 26;
    const lead = it.suppliers[0].supplier.leadTimeDays;
    const d = it.dailyUse;
    it.safetyStock = Math.round(d * 5);
    it.minStock = Math.round(d * 8);
    it.reorderPoint = Math.round(d * (lead + 6));
    it.maxStock = Math.round(d * (lead + 26));
    it.moq = Math.max(it.moq, ceilTo(d * 8, it.step));
    void rng;
  }
  for (const p of m.products) {
    const week = p.monthQty.slice(0, 6).reduce((a, b) => a + b, 0) / 6 / 4.3;
    p.item.minStock = Math.round(week * 0.5);
    p.item.safetyStock = Math.round(week * 0.4);
    p.item.reorderPoint = Math.round(week * 1.0);
    p.item.maxStock = Math.round(week * 2.5);
  }
}

import { ITEM_CATEGORIES } from "@/lib/schemas/masters";

// Which boxes the item form (Materials) shows for each category. Code, name, unit, min, reorder point, max and
// the COA tick are on every form.
// To change what a category asks for, edit FIELDS; nothing else needs to change.

export type ItemCategoryKey = (typeof ITEM_CATEGORIES)[number];
export type OptionalItemField =
  | "polymerGrade" | "safetyStock" | "shelfLifeDays" | "maxRegrindPct" | "packSize" | "unitPrice" | "requiresCoa" | "stockTracked";

const FIELDS: Record<ItemCategoryKey, OptionalItemField[]> = {
  RM_RESIN: ["polymerGrade", "safetyStock", "shelfLifeDays", "maxRegrindPct", "packSize"],
  RM_MASTERBATCH: ["polymerGrade", "safetyStock", "shelfLifeDays", "packSize"],
  RM_ADDITIVE: ["polymerGrade", "safetyStock", "shelfLifeDays", "packSize"],
  RM_FILLER: ["polymerGrade", "safetyStock", "shelfLifeDays", "packSize"],
  BOP: ["safetyStock", "shelfLifeDays", "packSize"],
  PACKAGING: ["safetyStock", "packSize"],
  RETURNABLE: ["safetyStock", "stockTracked"],
  FG: ["safetyStock", "packSize", "unitPrice"],
  REGRIND: ["polymerGrade"], // the BOM pairs a regrind with its resin by this
  CONSUMABLE: ["safetyStock", "shelfLifeDays", "packSize"],
};

/** HSN code is off the item form. A code already on file is kept. Set to true to ask for it again. */
export const SHOW_HSN = false;

/** No longer offered for an item; one that already has such a category keeps it. */
const RETIRED: readonly string[] = ["RM_ADDITIVE", "RM_FILLER", "RETURNABLE"];

/** Left to choose on every category. */
const ALWAYS: readonly OptionalItemField[] = ["requiresCoa"];

export const asksFor = (category: string, field: OptionalItemField) => ALWAYS.includes(field) || (FIELDS[category as ItemCategoryKey]?.includes(field) ?? false);

/** The categories to choose from: the current ones, plus the item's own if that is no longer offered. */
export const categoryChoices = (saved?: string) => ITEM_CATEGORIES.filter((c) => c === saved || !RETIRED.includes(c));

/** Finished goods and regrind are made here; everything else is bought and can have suppliers. */
export const isBought = (category: string) => category !== "FG" && category !== "REGRIND";

export const defaultUom = (category: string) => (category.startsWith("RM_") || category === "REGRIND" ? "KG" : "NOS");

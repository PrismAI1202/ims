// The plant's stores, as the Stores page tabs them: RM (resin, masterbatch, additives, BOPs), Consumables, PKG, Regrind, WIP and FG.
// A rack belongs to one store (`Location.store`); staging belongs to none, and a lot waiting there shows in the store its item goes to.
// Pure: shared by the Stores page, the store incharge's Home and the services.

export type StoreKind = "RM" | "CONSUMABLES" | "PKG" | "REGRIND" | "WIP" | "FG";
export type StoreKey = "rm" | "consumables" | "pkg" | "regrind" | "wip" | "fg";

/** The parts of one store's tab. Receive and Issue open their own pages; the rest are sections of /stock. */
export type StoreSection = "stock" | "staging" | "bins" | "receive" | "issue" | "returns" | "send" | "log" | "count" | "restock";

export interface StoreDef {
  key: StoreKey;
  kind: StoreKind;
  label: string;   // the tab
  name: string;    // a heading
  what: string;
  categories: string[]; // item categories kept here (WIP and FG both keep FG items; the bin decides which)
  sections: StoreSection[];
}

export const STORES: StoreDef[] = [
  {
    key: "rm", kind: "RM", label: "RM", name: "Raw material store", what: "Resin, masterbatch, additives and BOPs",
    categories: ["RM_RESIN", "RM_MASTERBATCH", "RM_ADDITIVE", "RM_FILLER", "BOP"],
    sections: ["stock", "staging", "bins", "receive", "issue", "returns"],
  },
  {
    key: "consumables", kind: "CONSUMABLES", label: "Consumables", name: "Consumables store", what: "Shop-floor consumables",
    categories: ["CONSUMABLE"], sections: ["stock", "count", "restock", "staging", "bins", "receive", "issue"],
  },
  {
    key: "pkg", kind: "PKG", label: "PKG", name: "Packaging store", what: "Boxes, polybags, crates",
    categories: ["PACKAGING", "RETURNABLE"], sections: ["stock", "staging", "bins", "receive", "issue"],
  },
  {
    key: "regrind", kind: "REGRIND", label: "Regrind", name: "Regrind store", what: "Reground rejects and runners, one lot per source",
    categories: ["REGRIND"], sections: ["stock", "staging", "bins", "returns"],
  },
  {
    key: "wip", kind: "WIP", label: "WIP", name: "WIP store", what: "Moulded parts after first QC, before they move to FG",
    categories: ["FG"], sections: ["stock", "send", "bins"],
  },
  {
    key: "fg", kind: "FG", label: "FG", name: "FG store", what: "Finished goods for dispatch: the log of what came in and went out",
    categories: ["FG"], sections: ["stock", "log", "bins"],
  },
];

export const SECTION_LABEL: Record<StoreSection, string> = {
  stock: "Stock", staging: "Staging", bins: "Bins", receive: "Receive (GRN)", issue: "Requests & issues",
  returns: "Returns in", send: "Send to FG / assembly", log: "In & out log",
  count: "Day-end count", restock: "Restock",
};

export const storeDef = (key: string | undefined): StoreDef => STORES.find((s) => s.key === key) ?? STORES[0];
export const storeByKind = (kind: StoreKind): StoreDef => STORES.find((s) => s.kind === kind)!;

/** Where a section lives. Receive and Issue are their own pages and keep the store in the address. */
export function sectionHref(store: StoreKey, section: StoreSection): string {
  if (section === "receive") return `/grn?store=${store}`;
  if (section === "issue") return `/requests?store=${store}`;
  return `/stock?store=${store}${section === "stock" ? "" : `&view=${section}`}`;
}

/** The store a rack belongs to: as set on its bins, else read from its name (F = FG, G = regrind, P = packaging, W = WIP, C1 = consumables). */
export function storeOfLocation(l: { type: string; rack: string; store?: string | null }): StoreKind | null {
  if (l.type !== "STORAGE") return null; // staging, and the place parts out for assembly are kept at
  if (l.store) return l.store as StoreKind;
  if (/^F\d*$/.test(l.rack)) return "FG";
  if (/^G\d*$/.test(l.rack)) return "REGRIND";
  if (/^P\d*$/.test(l.rack)) return "PKG";
  if (/^W\d*$/.test(l.rack)) return "WIP";
  if (/^C\d+$/.test(l.rack)) return "CONSUMABLES";
  return "RM";
}

/** The store an item is kept in. FG items go to WIP first (moulded parts) and to FG once moved; `where` decides when known. */
export function storeOfCategory(category: string): StoreKind {
  switch (category) {
    case "CONSUMABLE": return "CONSUMABLES";
    case "PACKAGING": case "RETURNABLE": return "PKG";
    case "REGRIND": return "REGRIND";
    case "FG": return "WIP";
    default: return "RM";
  }
}

/** Whole packs needed for a quantity (resin in 25 kg sacks): what goes out, and what is expected back. */
export function roundToPacks(qty: number, packSize: number | null | undefined): { give: number; packs: number | null; extra: number } {
  if (!packSize || packSize <= 0 || !(qty > 0)) return { give: qty, packs: null, extra: 0 };
  const packs = Math.ceil(qty / packSize - 1e-9);
  const give = Math.round(packs * packSize * 1000) / 1000;
  return { give, packs, extra: Math.round((give - qty) * 1000) / 1000 };
}

export const RETURN_SOURCES = [
  { key: "FIRST_QC", label: "First QC" },
  { key: "FINAL_QC", label: "Final QC" },
  { key: "PDI", label: "PDI" },
  { key: "CUSTOMER", label: "Customer return" },
  { key: "RUNNER", label: "Runner / sprue" },
] as const;
export type ReturnSourceKey = (typeof RETURN_SOURCES)[number]["key"];
export const returnSourceLabel = (k: string | null | undefined) => RETURN_SOURCES.find((r) => r.key === k)?.label ?? "—";

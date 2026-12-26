import { describe, expect, it } from "vitest";
import { roundToPacks, sectionHref, storeDef, storeOfCategory, storeOfLocation } from "./stores";

describe("which store a bin and an item belong to", () => {
  it("uses the store set on the bin, else reads it from the rack name; staging belongs to none", () => {
    expect(storeOfLocation({ type: "STORAGE", rack: "R1", store: "WIP" })).toBe("WIP");
    expect(storeOfLocation({ type: "STORAGE", rack: "F3" })).toBe("FG");
    expect(storeOfLocation({ type: "STORAGE", rack: "G1" })).toBe("REGRIND");
    expect(storeOfLocation({ type: "STORAGE", rack: "P2" })).toBe("PKG");
    expect(storeOfLocation({ type: "STORAGE", rack: "W1" })).toBe("WIP");
    expect(storeOfLocation({ type: "STORAGE", rack: "C1" })).toBe("CONSUMABLES");
    expect(storeOfLocation({ type: "STORAGE", rack: "C" })).toBe("RM"); // a plain "C" rack is not the consumables store
    expect(storeOfLocation({ type: "STORAGE", rack: "B2" })).toBe("RM");
    expect(storeOfLocation({ type: "STAGING", rack: "STG", store: "RM" })).toBeNull();
  });

  it("keeps BOPs and masterbatch in RM, crates in packaging, and moulded parts in WIP first", () => {
    expect(storeOfCategory("BOP")).toBe("RM");
    expect(storeOfCategory("RM_MASTERBATCH")).toBe("RM");
    expect(storeOfCategory("RETURNABLE")).toBe("PKG");
    expect(storeOfCategory("CONSUMABLE")).toBe("CONSUMABLES");
    expect(storeOfCategory("REGRIND")).toBe("REGRIND");
    expect(storeOfCategory("FG")).toBe("WIP");
  });

  it("sends Receive to its own page, keeping the store; issuing is the Issue desk's, not a store's", () => {
    expect(sectionHref("pkg", "receive")).toBe("/grn?store=pkg");
    expect(storeDef("rm").sections).toEqual(["staging", "stock", "bins", "receive"]);
    expect(storeDef("fg").sections).toEqual(["log", "stock", "bins"]);
    expect(sectionHref("wip", "send")).toBe("/stock?store=wip&view=send");
    expect(sectionHref("fg", "stock")).toBe("/stock?store=fg&view=stock"); // named, or a store with lots waiting opens on Staging
    expect(storeDef("nope").key).toBe("rm");
  });
});

describe("whole sacks", () => {
  it("rounds up to whole packs and says how much comes back", () => {
    expect(roundToPacks(60, 25)).toEqual({ give: 75, packs: 3, extra: 15 });
    expect(roundToPacks(50, 25)).toEqual({ give: 50, packs: 2, extra: 0 });
    expect(roundToPacks(0.5, 25)).toEqual({ give: 25, packs: 1, extra: 24.5 });
  });

  it("gives exactly what was asked when the item has no pack size", () => {
    expect(roundToPacks(60, null)).toEqual({ give: 60, packs: null, extra: 0 });
    expect(roundToPacks(60, 0)).toEqual({ give: 60, packs: null, extra: 0 });
  });
});

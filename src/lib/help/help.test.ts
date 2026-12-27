import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { QUALITY_TABS } from "@/lib/quality-tabs";
import { STORES, sectionHref } from "@/lib/stores";
import { VIEWS } from "@/lib/views";
import { forUser, helpFor, helpKey, wordFor } from ".";
import { SCREENS } from "./screens";
import { WORDS } from "./words";

const url = (u: string) => { const x = new URL(u, "http://x"); return [x.pathname, x.searchParams] as const; };
const key = (u: string) => helpKey(...url(u)), word = (u: string, name: string) => wordFor(...url(u), name);

/** Every page folder of the app, "[id]" filled in. */
function pages(dir: string, at = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? pages(join(dir, e.name), `${at}/${e.name.startsWith("[") ? "abc" : e.name}`) : e.name === "page.tsx" ? [at] : []);
}

describe("Help", () => {
  it("every page has it", () => {
    const missing = pages("src/app/(app)").filter((p) => p !== "/ui" && !helpFor(...url(p || "/")));
    expect(missing).toEqual([]);
    expect(VIEWS.filter((v) => v.key !== "scan" && !helpFor(...url(v.href))).map((v) => v.href)).toEqual([]);
  });
  it("every part of a store and every quality check has its own", () => {
    for (const s of STORES) for (const part of s.sections) expect(helpFor(...url(sectionHref(s.key, part))), `${s.key} ${part}`).toBeTruthy();
    expect(new Set(QUALITY_TABS.map((t) => key(`/quality?tab=${t}`))).size).toBe(QUALITY_TABS.length);
  });
  it("follows the open part of a screen", () => {
    expect(key("/orders")).toBe("orders");
    expect(key("/orders?dir=sell")).toBe("orders:customer");
    expect(key("/orders?dir=sell&view=dispatches&new=dispatch")).toBe("orders:new-dispatch");
    expect(key("/stock?store=wip&view=send")).toBe("stock:release");
    expect(key("/production?view=assembly")).toBe("production:assembly");
    expect(key("/bom/abc?edit=1")).toBe("bom:edit");
    expect(key("/maintenance?id=m1")).toBe("maintenance:moulds");
  });
  it("every text can be reached, and says something once", () => {
    for (const [k, h] of Object.entries(SCREENS)) {
      expect(h.about.length, k).toBeGreaterThan(20);
      for (const list of [h.buttons ?? [], [...(h.words ?? []), ...(h.tips ?? [])]]) { const names = list.map((e) => e[0].toLowerCase()); expect(names.filter((n, i) => names.indexOf(n) !== i), k).toEqual([]); }
    }
    const names = WORDS.map((w) => w[0].toLowerCase());
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });
  it("shows only what the person can do", () => {
    const h = SCREENS["orders"], names = (p: string[]) => forUser(h, p).buttons.map((b) => b[0]);
    expect(names([])).not.toContain("New supplier PO");
    expect(names(["po.manage"])).toContain("New supplier PO");
    expect(forUser(SCREENS.maintenance, ["plan.manage"]).steps).toHaveLength(2);
  });
});

describe("the small i", () => {
  it("takes the screen's own meaning first, then the app's", () => {
    expect(word("/mrp", "Status")).toMatch(/^Buy/);
    expect(word("/production", "Status")).toMatch(/^Waiting/);
    expect(word("/fg?view=hold", "PDI")).toMatch(/inspection/);
  });
  it("reads past a period or a date, in any case", () => {
    expect(word("/partners", "Ordered, 90 d")).toBe(word("/partners", "Ordered"));
    expect(word("/dashboard", "Materials to buy by 31 Jan")).toMatch(/run short/);
    expect(word("/masters", "STOCK LEVELS")).toBeTruthy();
  });
  it("stays away when there is nothing to say", () => expect(word("/orders", "Supplier name")).toBeUndefined());
});

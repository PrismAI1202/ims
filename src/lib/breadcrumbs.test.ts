import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parentOf, tabTitle, trailFor, type Crumb } from "./breadcrumbs";
import { VIEWS } from "./views";

const all = VIEWS.map((v) => ({ href: v.href, name: v.name }));
const at = (url: string, menu = all, own?: Crumb[]) => { const u = new URL(url, "http://x"); return trailFor(u.pathname, u.searchParams, menu, "My work", own); };
const text = (t: Crumb[]) => t.map((c) => c.label).join(" > ");

describe("trailFor", () => {
  it("Home has no trail", () => expect(at("/dashboard")).toEqual([]));
  it("names the store and the part of it", () => expect(text(at("/stock?store=wip&view=bins"))).toBe("My work > Stores > WIP store > Bins"));
  it("receiving sits under Stores, and stands alone for a role without Stores", () => {
    expect(text(at("/grn?store=rm"))).toBe("My work > Stores > Raw material store > Receive (GRN)");
    expect(text(at("/grn?store=rm", [{ href: "/grn", name: "Gate entry & GRN" }]))).toBe("My work > Gate entry & GRN");
  });
  it("Material requests sit under Production, and stand alone for a role without it", () => {
    expect(text(at("/requests"))).toBe("My work > Production > Material requests");
    expect(text(at("/requests", [{ href: "/requests", name: "Material requests" }]))).toBe("My work > Material requests");
  });
  it("a record shows by its kind until the page names it", () => {
    expect(text(at("/purchase/abc"))).toBe("My work > Orders > Supplier POs > Supplier PO");
    expect(text(at("/purchase/abc", all, [{ label: "Supplier POs", href: "/orders?dir=buy" }, { label: "PO-1" }]))).toBe("My work > Orders > Supplier POs > PO-1");
  });
  it("the last step is never a link, and Back goes to the one above it", () => {
    const t = at("/dispatch/d1/dc");
    expect(t.at(-1)).toEqual({ label: "Delivery challan" });
    expect(parentOf(t)).toEqual({ label: "Dispatch", href: "/dispatch/d1" });
  });
  it("Back from a tab leaves the screen, never opens the same page again", () => {
    for (const u of ["/orders", "/stock?store=rm&view=stock", "/grn?store=rm", "/quality?tab=inward", "/issue-desk", "/partners", "/maintenance"]) expect(parentOf(at(u))?.href, u).toBe("/dashboard");
    expect(parentOf(at("/purchase/po-1"))?.href).toBe("/orders?dir=buy");
    expect(parentOf(at("/issue-desk?slip=s1"))?.href).toBe("/issue-desk");
  });
  it("does not link to a screen the user can't open", () => {
    const t = at("/dispatch/d1/pdir", [{ href: "/quality", name: "Quality" }]);
    expect(t.filter((c) => c.href).map((c) => c.href)).toEqual(["/dashboard"]);
    expect(parentOf(t)?.href).toBe("/dashboard");
  });
  it("uses the name the user's own menu gives a screen", () => expect(text(at("/masters"))).toBe("My work > Masters"));

  // A new screen without a trail would show only "My work": this catches it.
  it("every screen in the app has a name in the trail", () => {
    const root = join(process.cwd(), "src/app/(app)"), pages: string[] = [];
    const walk = (dir: string, url: string) => {
      if (existsSync(join(dir, "page.tsx"))) pages.push(url);
      for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isDirectory()) walk(join(dir, d.name), `${url}/${d.name.startsWith("[") ? "id1" : d.name}`);
    };
    walk(root, "");
    expect(pages.length).toBeGreaterThan(35);
    expect(pages.filter((p) => !["/dashboard", "/ui"].includes(p) && at(p).length < 2)).toEqual([]);
  });
});

describe("tabTitle", () => {
  const tab = (url: string, own?: Crumb[]) => tabTitle(at(url, all, own), "My work");
  it("names the view first, then the screens above it", () => {
    expect(tab("/dashboard")).toBe("My work · IMS");
    expect(tab("/trace")).toBe("Traceability · IMS");
    expect(tab("/stock?store=wip&view=bins")).toBe("Bins · WIP store · Stores · IMS");
  });
  it("names the open record", () => expect(tab("/purchase/abc", [{ label: "Supplier POs", href: "/orders?dir=buy" }, { label: "PO-1" }])).toBe("PO-1 · Supplier POs · Orders · IMS"));
  it("follows the name the menu gives a screen", () => expect(tabTitle(at("/masters", [{ href: "/masters", name: "Admin · Renamed" }]), "My work")).toBe("Renamed · IMS"));
});

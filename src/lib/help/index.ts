import type { Permission } from "@/server/auth/permissions";
import { readTab } from "@/lib/quality-tabs";
import { receiveTab } from "@/lib/receive";
import { SCREENS } from "./screens";
import type { Entry, Help } from "./types";
import { WORDS } from "./words";

export type { Entry, Help };

/** The Help text for an address: the open part of a screen when it has its own, else the screen. */
export function helpKey(path: string, p: URLSearchParams): string {
  const [, a = "", b, c] = path.split("/"), get = (k: string) => p.get(k) ?? "";
  switch (a) {
    case "": case "dashboard": return "home";
    case "orders":
      if (b === "close") return "orders:close";
      if (b === "po") return "orders:new-po";
      if (get("new") === "dispatch") return "orders:new-dispatch";
      if (get("new") === "import") return "orders:import";
      if (get("view") === "dispatches" || get("kind") === "dispatch") return "orders:dispatches";
      return get("dir") === "sell" || get("kind") === "demand" ? "orders:customer" : "orders";
    case "purchase": return b === "approvals" ? "purchase:approvals" : "purchase";
    case "dispatch": return c ? "dispatch:paper" : "dispatch";
    case "demand": return b === "po" ? "demand:new" : "demand";
    case "masters": return b === "bin-labels" ? "masters:labels" : b === "checks" ? "masters:checks" : b === "presets" ? (c ? "masters:preset" : "masters:presets") : b === "items" || get("new") || get("item") ? "masters:item" : "masters";
    case "bom":
      if (b === "groups") return get("id") ? "bom:group" : "bom:groups";
      if (get("master") || (b === "master" && get("edit"))) return "bom:master";
      if (get("edit") || (!b && (get("new") || get("master") || get("draft") || get("request")))) return "bom:edit";
      if (b === "master") return "bom:master-one";
      return b ? "bom:one" : "bom";
    case "partners": return b === "prices" ? "partners:prices" : get("tab") === "customers" ? "partners:customers" : "partners";
    case "planning": return b === "import" ? "planning:import" : "planning";
    case "production": return get("view") === "assembly" ? "production:assembly" : get("view") === "history" || (get("q") && !get("view")) ? "production:history" : "production";
    case "issue-desk": return get("tab") === "returns" || get("ret") ? "issue-desk:returns" : "issue-desk";
    case "stock": {
      if (b === "labels") return "stock:labels";
      const part = { bins: "bins", counts: "bins", staging: "staging", returns: "staging", send: "release", log: "log", count: "count", restock: "restock" }[get("view")];
      return part ? `stock:${part}` : "stock";
    }
    case "fg": {
      if (b === "labels") return "stock:labels";
      if (get("tab") === "crates" || get("view") === "crates") return "fg:crates";
      const part = { pack: "pack", ready: "pack", qa: "lots", hold: "lots", stock: "stock", boxes: "boxes" }[get("view")];
      return part ? `fg:${part}` : "fg";
    }
    case "maintenance": {
      const tab = get("id") || get("new") === "mould" ? "moulds" : get("machine") || get("new") === "machine" ? "machines" : get("tab");
      return tab === "moulds" || tab === "machines" ? `maintenance:${tab}` : "maintenance";
    }
    case "quality": { const tab = readTab(get("tab") || undefined); return `quality:${tab && tab !== "inward" ? tab : "firstqc"}`; }
    case "receive": { const tab = receiveTab(get("tab")); return b === "new" ? "receive:new" : b ? "receive:one" : tab === "deliveries" ? "receive" : `receive:${tab}`; }
    case "qc": case "rtv": return "quality:paper";
    default: return a;
  }
}

export const helpFor = (path: string, p: URLSearchParams): Help | undefined => SCREENS[helpKey(path, p)];

/** Only what this person can do: a button they don't have would only puzzle them. */
export function forUser(h: Help, permissions: readonly string[]): { steps: string[]; buttons: Entry[]; words: Entry[] } {
  const may = (need?: Permission | Permission[]) => !need || [need].flat().some((n) => permissions.includes(n));
  return {
    steps: (h.steps ?? []).filter((s) => typeof s === "string" || may(s[1])).map((s) => (typeof s === "string" ? s : s[0])),
    buttons: (h.buttons ?? []).filter((b) => may(b[2])), words: (h.words ?? []).filter((w) => may(w[2])),
  };
}

const plain = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ").replace(/’/g, "'");
const lists = new Map<Entry[], Map<string, string>>();
/** Some names carry a period or a date ("Ordered, 90 d", "Materials to buy by 31 Jan"): the name alone is what is explained. */
const short = (s: string) => new Set([s, s.split(",")[0], s.replace(/ by \d.*$/, "")]);
const look = (list: Entry[] | undefined, name: string) => {
  if (!list) return undefined;
  let m = lists.get(list);
  if (!m) lists.set(list, (m = new Map(list.map(([k, v]) => [plain(k), v]))));
  return m.get(name);
};

/** What a heading or figure means on this screen, or anywhere in the app. */
export function wordFor(path: string, p: URLSearchParams, name: string): string | undefined {
  const key = helpKey(path, p), open = SCREENS[key], whole = key.includes(":") ? SCREENS[key.split(":")[0]] : undefined;
  for (const n of short(plain(name))) {
    const found = look(open?.words, n) ?? look(open?.tips, n) ?? look(WORDS, n) ?? look(whole?.words, n) ?? look(whole?.tips, n);
    if (found) return found;
  }
  return undefined;
}

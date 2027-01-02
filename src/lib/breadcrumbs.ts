import { QUALITY_TAB_LABEL, readTab } from "@/lib/quality-tabs";
import { RECEIVE_TABS, receiveHref, receiveTab } from "@/lib/receive";
import { SECTION_LABEL, sectionHref, STORES, type StoreSection } from "@/lib/stores";
import { VIEWS } from "@/lib/views";

// Where the user is, as a trail: My work > screen > part of the screen > record. Read from the address, so every screen has one; a page that
// knows more (the name of a PO, the store it opened on) gives its own ending with <CrumbTail>. Pure: used by the bar in the app frame.

/** `tab`: one of the views of a screen, not a step into it. Back from it leaves the screen. */
export interface Crumb { label: string; href?: string; tab?: boolean }
/** The screens in this user's menu, under the names the menu gives them. */
export interface CrumbMenu { href: string; name: string }

const short = (name: string) => name.split(" · ").pop()!;
const SECTIONS = Object.keys(SECTION_LABEL) as StoreSection[];

const SUPPLIER_POS: Crumb = { label: "Supplier POs", href: "/orders?dir=buy", tab: true };
const CUSTOMER_POS: Crumb = { label: "Customer POs", href: "/orders?dir=sell", tab: true };
const DISPATCHES: Crumb = { label: "Dispatches", href: "/orders?kind=dispatch", tab: true };
export const MASTER_BOMS: Crumb = { label: "Master BOMs", href: "/bom?show=master" };

/** Store and section, as the Stores screen opened them. */
export function storeCrumbs(store: string, section: StoreSection): Crumb[] {
  const s = STORES.find((x) => x.key === store) ?? STORES[0];
  return [{ label: s.name, href: sectionHref(s.key, "stock") }, { label: SECTION_LABEL[section], tab: true }];
}

/** The screen an address belongs to, and what comes after it. Records show by kind ("Supplier PO") until the page gives their name. */
function place(path: string, p: URLSearchParams): { screen: string; tail: Crumb[] } {
  const [, a = "", b, c] = path.split("/"), get = (k: string) => p.get(k) ?? "";
  switch (a) {
    case "orders":
      if (b === "po") return { screen: "/orders", tail: [SUPPLIER_POS, { label: "New supplier PO" }] };
      if (b === "close") return { screen: "/orders", tail: [CUSTOMER_POS, { label: "Close order" }] };
      if (get("kind") === "dispatch" || get("view") === "dispatches" || get("new") === "dispatch") return { screen: "/orders", tail: [DISPATCHES] };
      return { screen: "/orders", tail: [get("dir") === "sell" || get("kind") === "demand" ? CUSTOMER_POS : SUPPLIER_POS] };
    case "purchase":
      return { screen: "/orders", tail: [SUPPLIER_POS, { label: b === "approvals" ? "Orders to approve" : "Supplier PO" }] };
    case "dispatch":
      return { screen: "/orders", tail: [DISPATCHES, { label: "Dispatch", href: `/dispatch/${b}` }, ...(c === "dc" ? [{ label: "Delivery challan" }] : c === "pdir" ? [{ label: "Inspection report" }] : [])] };
    case "demand":
      return { screen: "/demand", tail: b === "po" ? [{ label: "New customer PO" }] : [] };
    case "bom":
      if (b === "groups") return { screen: "/bom", tail: [{ label: "Equivalent groups", href: "/bom/groups" }, ...(get("id") ? [{ label: "Group" }] : [])] };
      if (b === "master") return { screen: "/bom", tail: [MASTER_BOMS, { label: "Master BOM" }] };
      if (b) return { screen: "/bom", tail: [{ label: "BOM" }] };
      return { screen: "/bom", tail: get("import") ? [{ label: "Import from file" }] : get("master") ? [{ label: "New master BOM" }] : get("new") ? [{ label: "New BOM" }] : get("show") === "master" ? [MASTER_BOMS] : [] };
    case "partners": {
      if (b === "prices") return { screen: "/partners", tail: [{ label: "Price changes" }] };
      const customers = get("tab") === "customers", list = { label: customers ? "Customers" : "Suppliers", href: `/partners?tab=${customers ? "customers" : "suppliers"}`, tab: true };
      return { screen: "/partners", tail: get("id") ? [list, { label: customers ? "Customer" : "Supplier" }] : [list] };
    }
    case "receive": {
      const t = RECEIVE_TABS.find((x) => x.key === receiveTab(b ? "deliveries" : get("tab")))!, list: Crumb = { label: t.title, href: receiveHref(t.key), tab: true };
      const open = b === "new" ? "New delivery" : b ? "Delivery" : get("lot") ? "Check a lot" : get("report") ? "Report" : null;
      return { screen: "/receive", tail: open ? [list, { label: open }] : [list] };
    }
    case "stock": {
      if (b === "labels") return { screen: "/stock", tail: [{ label: "Lot labels" }] };
      const store = STORES.find((s) => s.key === get("store")), section = SECTIONS.find((s) => s === get("view"));
      if (store && section) return { screen: "/stock", tail: storeCrumbs(store.key, section) };
      return { screen: "/stock", tail: store ? [{ label: store.name, tab: true }] : section ? [{ label: SECTION_LABEL[section], tab: true }] : [] };
    }
    case "masters": return { screen: "/masters", tail: b === "bin-labels" ? [{ label: "Bin labels" }] : b === "checks" ? [{ label: "QC presets", href: "/masters/presets" }, { label: "Default checks" }] : b === "presets" ? [{ label: "QC presets", href: "/masters/presets" }, ...(c ? [{ label: c === "new" ? "New preset" : "Preset" }] : [])] : b === "items" ? [{ label: c === "new" ? "New item" : "Item" }] : [] };
    case "fg": return { screen: "/fg", tail: b === "labels" ? [{ label: "Box labels" }] : [] };
    case "quality": {
      const tab = readTab(get("tab") || undefined);
      return { screen: "/quality", tail: tab ? [{ label: QUALITY_TAB_LABEL[tab], href: `/quality?tab=${tab}`, tab: true }] : [] };
    }
    case "qc": return { screen: "/quality", tail: [{ label: "Lot tag" }] };
    case "rtv": return { screen: "/receive", tail: [{ label: "Send back", href: receiveHref("returns") }, { label: "Debit note" }] };
    case "issue-desk": {
      const back = get("tab") === "returns" || !!get("ret"), list = { label: back ? "Returns" : "MR slips", href: back ? "/issue-desk?tab=returns" : "/issue-desk", tab: true };
      return { screen: "/issue-desk", tail: get("ret") ? [list, { label: "Return" }] : get("slip") ? [list, { label: "MR slip" }] : [list] };
    }
    case "planning": return { screen: "/planning", tail: b === "import" ? [{ label: "Upload a plan" }] : [] };
    case "requests": return { screen: "/production", tail: [{ label: "Material requests", tab: true }] };
    case "production": return { screen: "/production", tail: get("view") === "history" ? [{ label: "History" }] : [] };
    case "maintenance": {
      const tab = get("id") ? "moulds" : get("machine") ? "machines" : get("tab");
      const list = tab === "moulds" ? { label: "Moulds", href: "/maintenance?tab=moulds", tab: true } : tab === "machines" ? { label: "Machines", href: "/maintenance?tab=machines", tab: true } : { label: "Run times", href: "/maintenance", tab: true };
      return { screen: "/maintenance", tail: get("id") ? [list, { label: "Mould" }] : get("machine") ? [list, { label: "Machine" }] : [list] };
    }
    case "trace": return { screen: "/trace", tail: get("q").trim() ? [{ label: get("q").trim() }] : [] };
    case "scan": {
      const step = { issue: "Issue", transfer: "Transfer", dispatch: "Load a truck" }[b ?? ""];
      return { screen: "/scan", tail: step ? [{ label: step }] : [] };
    }
    default: return { screen: `/${a}`, tail: [] };
  }
}

/** Screens with no entry in the view list, and those whose menu name is not the best one here. */
const NAMES: Record<string, string> = { "/requests": "Material requests", "/account": "My account", "/more": "More", "/scan": "Scanner" };

/**
 * The whole trail for an address. Only screens in the user's menu are links; the rest are plain text, so a crumb never leads to "you can't open this".
 * The last crumb is where the user is and never links. Home itself has no trail.
 */
export function trailFor(path: string, params: URLSearchParams, menu: readonly CrumbMenu[], home: string, own?: readonly Crumb[] | null): Crumb[] {
  if (path === "/dashboard" || path === "/") return [];
  const at = place(path, params), mine = (href: string) => menu.find((m) => m.href === href);
  // Material requests is a part of Production. A role without Production has it as a screen of its own.
  const alone = path === "/requests" && !mine("/production"), screen = alone ? path : at.screen;
  const tail = alone ? [] : own ?? at.tail;
  const open = mine(screen), view = VIEWS.find((v) => v.href === screen);
  const first: Crumb = { label: open ? short(open.name) : NAMES[screen] ?? short(view?.name ?? "") };
  if (open) first.href = screen;
  const reach = (c: Crumb): Crumb => (c.href && !open ? { label: c.label } : c);
  const all = [{ label: home, href: "/dashboard" }, ...(first.label ? [first] : []), ...tail.map(reach)];
  return all.map((c, i) => (i === all.length - 1 ? { label: c.label, ...(c.tab && { tab: true }) } : c));
}

/** The browser tab's title: only the page the user is on, the last step of the trail. Home has no trail, so it goes by its own name. */
export const tabTitle = (trail: readonly Crumb[], home: string) => trail.at(-1)?.label ?? home;

/** Where "Back" goes: the nearest step above this one that opens. From a tab of a screen that is out of the screen: going "up" would open the same page again. */
export const parentOf = (trail: readonly Crumb[]): Crumb | undefined => (trail.at(-1)?.tab ? trail[0] : trail.slice(0, -1).findLast((c) => c.href));

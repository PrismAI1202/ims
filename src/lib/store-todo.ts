import { storeByKind, storeOfCategory, type StoreKind } from "@/lib/stores";
import { fmtDate, fmtMoment, plantDay } from "@/lib/plant-time";

// The store incharge's to-do list: one line per piece of work, most urgent first, each with what to do, for what, and the button that
// opens it. Work that can't be done yet says what it waits for. Pure: services/store-home.ts gathers the facts.

export type TodoWhen = "now" | "next" | "blocked"; // do it now; coming up; can't be done yet
export interface Todo { key: string; when: TodoWhen; title: string; sub: string; action: string; href: string; /** Which right it takes, checked by the screen that shows it. */ needs: TodoNeed }
export type TodoNeed = "issue" | "receive" | "store" | "rtv" | "return" | "order" | "approve" | "count" | "release";

export interface TodoSlip {
  id: string; number: string; machine: string | null; job: string | null; startsAt: string | null; waitedMin: number; supply: "all" | "some" | "none";
  lines: { itemId: string; code: string; uom: string; left: number; have: number; pendingQc: number }[]; // what is still to give, of each item
}
export interface TodoPo { id: string; number: string; supplier: string; expected: string | null; /** Its truck is here: QA is checking it, or its GRN waits (`gate`). */ atDock?: boolean; items: { itemId: string; code: string }[] }
export interface TodoLot { category: string; state: "qc" | "store" | "rejected"; since: Date }
export interface TodoInput {
  now: Date; slips: TodoSlip[]; pos: TodoPo[]; staging: TodoLot[];
  gate: number;                              // deliveries QA is done with, waiting for the GRN
  held: number;                              // rejected at the dock, standing in the reject area
  slipsOut: number;                          // issue slips with material to come back
  toOrder: string[];                         // item codes the planner asked for
  posToApprove: number; toCount: number; toRestock: number;
  toRelease: number;                         // customer POs due in 7 days waiting on parts in WIP
}

const n = (x: number) => (Math.round(x * 10) / 10).toLocaleString("en-IN");
const some = (k: number, one: string, many = `${one}s`) => `${n(k)} ${k === 1 ? one : many}`;
const first = (codes: string[], max = 3) => `${codes.slice(0, max).join(", ")}${codes.length > max ? ` and ${codes.length - max} more` : ""}`;
export const waited = (min: number) => (min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : some(Math.floor(min / 1440), "day"));
const SOON = 7; // days ahead a delivery is worth listing

export function storeTodos(inp: TodoInput): Todo[] {
  const today = plantDay(inp.now.getTime()), out: (Todo & { rank: number })[] = [];
  const add = (rank: number, t: Todo) => out.push({ ...t, rank });
  const poFor = (itemId: string) => inp.pos.filter((p) => p.items.some((i) => i.itemId === itemId)).sort((a, b) => (a.expected ?? "9").localeCompare(b.expected ?? "9"))[0];
  const blocking = new Set<string>(); // orders a slip waits for: the most urgent to receive

  for (const s of inp.slips) {
    const forWhat = [s.job, s.startsAt && Date.parse(s.startsAt) > inp.now.getTime() && !s.job?.includes("starts") ? `starts ${fmtMoment(Date.parse(s.startsAt))}` : null].filter(Boolean).join(", ");
    const to = s.machine ? ` to ${s.machine}` : "", give = (ls: TodoSlip["lines"]) => first(ls.map((l) => `${n(l.left)} ${l.uom} ${l.code}`));
    const short = s.lines.filter((l) => l.have < l.left), can = s.lines.filter((l) => l.have > 0);
    if (s.supply !== "none") {
      add(0, { key: `mr-${s.id}`, when: "now", needs: "issue", title: `Issue ${give(can)}${to}`, action: "Issue", href: `/issue-desk?slip=${s.id}`,
        sub: [s.number, forWhat, `waiting ${waited(s.waitedMin)}`, short.length ? `not enough ${first(short.map((l) => l.code))}` : null].filter(Boolean).join(" · ") });
      for (const l of short) { const p = poFor(l.itemId); if (p) blocking.add(p.id); }
      continue;
    }
    const l = short[0], p = l && poFor(l.itemId), qc = !!l && l.pendingQc > 0;
    if (p) blocking.add(p.id);
    add(5, { key: `mr-${s.id}`, when: "blocked", needs: "issue", title: `${give(s.lines)}${to}: none in stock`,
      sub: [s.number, forWhat, qc ? "received, waiting for QA to pass it" : p?.atDock ? `at the dock on ${p.number}, before its GRN` : p ? `on order, ${p.number} from ${p.supplier}${p.expected ? `, ${p.expected < today ? "was due" : "due"} ${fmtDate(p.expected)}` : ""}` : "not on order", `waiting ${waited(s.waitedMin)}`].filter(Boolean).join(" · "),
      ...(p && !qc ? { action: "See the order", href: `/purchase/${p.id}` } : { action: "See the slip", href: `/issue-desk?slip=${s.id}` }) });
  }

  if (inp.gate > 0) add(1, { key: "gate", when: "now", needs: "receive", title: `Raise the GRN for ${some(inp.gate, "delivery", "deliveries")}`, sub: "QA has checked everything on it", action: "Create GRN", href: "/receive?show=dock" });
  for (const p of inp.pos) {
    if (p.atDock) continue;
    const late = !!p.expected && p.expected < today, due = p.expected === today, need = blocking.has(p.id);
    const inDays = p.expected ? (Date.parse(p.expected) - Date.parse(today)) / 86_400_000 : 0;
    if (!late && !due && !need && inDays > SOON) continue;
    add(need ? 1.5 : late || due ? 2 : 4, { key: `po-${p.id}`, when: late || due || need ? "now" : "next", needs: "receive", title: `Receive ${p.number} from ${p.supplier}`,
      sub: [first(p.items.map((i) => i.code)), p.expected ? `${late ? "was due" : due ? "due today" : "due"}${due ? "" : ` ${fmtDate(p.expected)}`}` : "no date agreed", need ? "a machine waits for it" : null].filter(Boolean).join(" · "),
      action: "Receive", href: `/receive/new?po=${p.id}` });
  }

  const byStore = (state: TodoLot["state"]) => {
    const m = new Map<StoreKind, TodoLot[]>();
    for (const l of inp.staging) if (l.state === state) { const k = storeOfCategory(l.category); m.set(k, [...(m.get(k) ?? []), l]); }
    return [...m];
  };
  for (const [kind, lots] of byStore("store")) {
    const st = storeByKind(kind), oldest = Math.min(...lots.map((l) => l.since.getTime()));
    add(1.7, { key: `store-${st.key}`, when: "now", needs: "store", title: `Count and store ${some(lots.length, "lot")} in ${st.label}`, sub: `Passed by QA, in staging · oldest ${waited(Math.max(0, Math.floor((inp.now.getTime() - oldest) / 60_000)))}`, action: "Count & store", href: `/stock?store=${st.key}&view=staging` });
  }
  const bad = inp.staging.filter((l) => l.state === "rejected").length + inp.held;
  if (bad) add(3.4, { key: "rtv", when: "now", needs: "rtv", title: `Send back ${some(bad, "rejected lot")}`, sub: "Rejected by QA, still here", action: "Open", href: "/receive?tab=returns" });

  if (inp.toRelease) add(1.8, { key: "release", when: "now", needs: "release", title: `Move parts for ${some(inp.toRelease, "customer PO")} from WIP to FG`, sub: "Due within 7 days, and the parts are still in WIP", action: "Release", href: "/stock?store=wip&view=send" });
  if (inp.toOrder.length) add(2.5, { key: "order", when: "now", needs: "order", title: `Order ${some(inp.toOrder.length, "item")} the planner asked for`, sub: first(inp.toOrder), action: "Order", href: "/mrp?tab=asked" });
  if (inp.posToApprove) add(2.6, { key: "approve", when: "now", needs: "approve", title: `Approve ${some(inp.posToApprove, "supplier order")}`, sub: "They go to the supplier once you approve", action: "Approve", href: "/purchase/approvals" });
  if (inp.toCount) add(3.5, { key: "count", when: "now", needs: "count", title: `Count ${some(inp.toCount, "consumable")}`, sub: "Today's day-end count", action: "Count", href: "/stock?store=consumables&view=count" });
  if (inp.toRestock) add(3.6, { key: "restock", when: "now", needs: "order", title: `Restock ${some(inp.toRestock, "consumable")}`, sub: "Running low for how fast they are used", action: "Restock", href: "/stock?store=consumables&view=restock" });
  if (inp.slipsOut) add(4.5, { key: "returns", when: "next", needs: "return", title: `Take back what is left from ${some(inp.slipsOut, "issue slip")}`, sub: "Given beyond what the jobs need", action: "Check returns", href: "/issue-desk?tab=returns" });

  // What can be done now, then what is stuck (so it is not lost at the bottom), then what is coming up. Each in the order given: jobs by their start, orders by their date.
  const group = { now: 0, blocked: 1, next: 2 };
  return out.map((t, i) => ({ t, i })).sort((a, b) => group[a.t.when] - group[b.t.when] || a.t.rank - b.t.rank || a.i - b.i).map(({ t: { rank, ...t } }) => (void rank, t));
}

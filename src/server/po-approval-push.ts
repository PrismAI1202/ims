import { dayYear } from "@/components/partners/format";
import { pushAfter } from "@/server/push";

/** Tells admins that a PO was raised at a price other than the one on file. */
export function tellPriceOnPo(po: { id: string; poNumber: string }, reason: string, by: { id: string; name: string }) {
  pushAfter({ view: "settings", perm: "users.manage", exceptUserId: by.id }, {
    title: `${po.poNumber} has a different price`, body: `${by.name}: ${reason.trim()}`, url: `/purchase/${po.id}`, tag: "po-amendment",
  });
}

/** Tells whoever approves supplier orders (the Store Incharge) that there is one to decide. Call it from a server action. */
export function tellApprovers(pos: { id: string; poNumber: string }[], by: { id: string; name: string }) {
  if (pos.length === 0) return;
  pushAfter({ view: "orders", perm: "po.approve", exceptUserId: by.id }, {
    title: pos.length === 1 ? `${pos[0].poNumber} needs your approval` : `${pos.length} supplier orders need your approval`,
    body: `Asked for by ${by.name}`, url: pos.length === 1 ? `/purchase/${pos[0].id}` : "/purchase/approvals", tag: "po-approval",
  });
}

/** Tells whoever buys (the Store Incharge) that the planner asked for material. */
export function tellBuyers(request: { requestNumber: string; lines: unknown[] }, by: { id: string; name: string }) {
  pushAfter({ view: "orders", perm: "po.manage", exceptUserId: by.id }, {
    title: `${request.lines.length} item${request.lines.length === 1 ? "" : "s"} to order`, body: `Asked for by ${by.name} (${request.requestNumber})`, url: "/purchase/to-order", tag: "buy-request",
  });
}

/** Tells the Planner what became of the material they asked for: ordered, or rejected with a reason. */
export function tellAsked(what: { ordered: string[] } | { rejected: string; codes: string[] }, by: { id: string; name: string }) {
  const no = "rejected" in what;
  pushAfter({ view: "mrp", perm: "mrp.plan", exceptUserId: by.id }, {
    title: no ? `${what.codes.join(", ")}: request rejected` : "The material you asked for is ordered",
    body: no ? `${by.name}: ${what.rejected.trim()}` : `${what.ordered.join(", ")}. It counts for the plan once the supplier accepts with a delivery date.`, url: "/mrp?tab=requests", tag: "po-decision",
  });
}

/** Tells the Planner that the supplier accepted an order but will deliver later than asked. */
export function tellLatePromise(po: { id: string; poNumber: string }, later: { code: string; promised: Date }[], by: { id: string }) {
  if (later.length === 0) return;
  pushAfter({ view: "mrp", perm: "mrp.plan", exceptUserId: by.id }, {
    title: `${po.poNumber} will come later than asked`, body: later.map((l) => `${l.code} on ${dayYear(l.promised.toISOString())}`).join(", "), url: `/purchase/${po.id}`, tag: "po-decision",
  });
}

/** Tells the Planner how the Store Incharge decided their order request. Call it from a server action once the decision is saved. */
export function tellPlanner(po: { poNumber: string }, decision: { rejected?: string }, by: { id: string; name: string }) {
  pushAfter({ view: "mrp", perm: "mrp.plan", exceptUserId: by.id }, {
    title: decision.rejected ? `${po.poNumber} rejected` : `${po.poNumber} approved`,
    body: decision.rejected ? `${by.name}: ${decision.rejected.trim()}` : `Approved by ${by.name}. It can go to the supplier.`,
    url: "/mrp?tab=requests", tag: "po-decision",
  });
}

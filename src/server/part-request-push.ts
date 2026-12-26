import { pushAfter } from "@/server/push";

/** Tells whoever makes BOMs (the admin) that a customer PO waits for one. Call it from a server action. */
export function tellBomMaker(codes: string[], poNumber: string, by: { id: string; name: string }) {
  if (codes.length === 0) return;
  pushAfter({ view: "bom", perm: "bom.manage", exceptUserId: by.id }, {
    title: codes.length === 1 ? `${codes[0]} needs a BOM` : `${codes.length} products need a BOM`,
    body: `Asked for by ${by.name}. Customer PO ${poNumber} waits for it.`, url: "/bom", tag: "part-request",
  });
}

/** Tells the Planner that the BOM is there, or why it won't be. */
export function tellPoPlanner(code: string, decision: { rejected?: string }, by: { id: string; name: string }) {
  pushAfter({ view: "demand", perm: "mrp.plan", exceptUserId: by.id }, {
    title: decision.rejected ? `No BOM for ${code}` : `${code} has its BOM`,
    body: decision.rejected ? `${by.name}: ${decision.rejected.trim()}` : "You can confirm the customer PO that waited for it.",
    url: "/demand", tag: "part-request",
  });
}

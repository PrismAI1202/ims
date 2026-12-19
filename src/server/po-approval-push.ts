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
    body: `Asked for by ${by.name}`, url: pos.length === 1 ? `/purchase/${pos[0].id}` : "/orders?kind=po", tag: "po-approval",
  });
}

# Prompt: Store Incharge approves supplier orders

Copy everything below the line into your coding assistant, or read it as the brief. The Planner's half is already built.

---

Build the Store Incharge's side of supplier order approval in this repo (Next.js, Prisma). Read `CLAUDE.md` first, especially "Supplier order approval" and "Errors and action flow".

## What happens

1. The Planner asks for a supplier order. **Already built.** It is saved with status `PENDING_APPROVAL`.
2. The Store Incharge sees it, then approves it or rejects it with a reason. **This is your part.**
3. The Planner sees the result. **Already built.** A rejected item goes back to their "To buy" list with the reason.

## Set up first

Pull the branch. It brings two migrations, `20261219100000_po_approval` (this feature) and `20261219180000_partner_contacts_prices` (contacts and price approval). Then:

    npx prisma migrate deploy
    npx prisma generate
    DATABASE_URL="postgresql://ims:ims@localhost:5433/ims_test?schema=public" npx prisma migrate deploy

Restart `npm run dev` afterwards. A server that was already running does not know the new statuses and fails with "Expected PoStatus".

## Already there: use it, don't recreate it

| What | Where |
|---|---|
| Statuses `PENDING_APPROVAL`, `REJECTED` | `PoStatus` in `prisma/schema.prisma` |
| `requestedBy`, `decidedAt`, `decidedById`, `decidedBy`, `rejectReason` | `PurchaseOrder` |
| Permission `po.approve`, given to `STORE_INCHARGE` | `src/server/auth/permissions.ts`, migration |
| Push to the approver when an order is asked for | `src/server/po-approval-push.ts` |
| "Waiting for the store incharge" card and the rejected message | `src/app/(app)/purchase/[id]/page.tsx` |

You should not need a migration.

## Build

**1. Service: `src/server/services/po-approval.ts`**

    approvePoRequest(id: string, by: { id: string; name: string }, db?: PrismaClient)
    rejectPoRequest(id: string, reason: string, by: { id: string; name: string }, db?: PrismaClient)

- Approve sets `status: "APPROVED"`, `decidedAt`, `decidedById`, `decidedBy`.
- Reject sets `status: "REJECTED"`, `rejectReason`, and the same three fields. The reason is required, trimmed, at least 5 characters. Otherwise throw `new DomainError(message, ["reason"])`.
- Update only where `status` is `PENDING_APPROVAL` (`updateMany`, then check the count), so two people can't both decide. If nothing changed, throw a `DomainError` saying it was already decided or cancelled. `decideFirstOff` in `firstoff.ts` is the pattern.
- `decidedAt` matters: the Planner's delivery times are counted from it, and their Order requests list shows decided orders by it.

**2. Where the Store Incharge decides**

- Add **Approve** and **Reject** to the waiting card on `/purchase/[id]`. The push notification for one order opens this page. Show them only with `can(user, "po.approve")`. Reject asks for the reason in the same place.
- Give them a list of waiting orders: supplier, items and quantities, value, who asked, wanted-by date. Put it where it suits the store screens. `/orders?kind=po` already shows these orders as "WAITING FOR APPROVAL", and the push for several orders opens it.
- Add a task to `TASKS` in `src/server/services/inbox.ts`: view `orders`, perm `po.approve`, title "Supplier orders to approve", counting `PENDING_APPROVAL`.

**3. Tell the Planner**

After each decision, from the server action:

    pushAfter({ view: "mrp", perm: "mrp.plan", exceptUserId: user.id }, { title, body, url: "/mrp?tab=requests", tag: "po-decision" })

Put the reason in the body when it was rejected.

## Rules both sides rely on

- Every server action calls `requirePermission("po.approve")` itself.
- `REJECTED` is final. Don't reopen it or edit its lines. The Planner sends a new request.
- The Store Incharge doesn't change quantities while approving. If one is wrong, reject it and say what to change.
- Nothing can be received until it is approved. `createGrn` already refuses it.
- If the Planner changes an approved order, it comes back to `PENDING_APPROVAL` with the old decision cleared. The same order can therefore need approving more than once.
- The Planner may cancel a request while it waits, so handle "already cancelled" politely.
- A waiting order can carry a "Different price" note: its price isn't the supplier's price on file, and the Planner said why (`PoAmendment` with `revision: 0`). Show that reason next to Approve and Reject. Marking the note as seen stays with the Admin.
- Use the existing components and simple English. Say "Approve", "Reject" and "Reason".

## Please don't change

These belong to the Planner's side: `src/app/(app)/mrp/`, `src/components/mrp-table.tsx`, `item-plan-panel.tsx`, `create-orders-panel.tsx`, and `src/server/services/mrp.ts`, `item-plan.ts`, `po-requests.ts`. If you need something from them, or a different field or status, ask first.

## Done when

- Approving makes the order receivable on Gate entry & GRN.
- Rejecting without a reason is refused, and what was typed stays on the page.
- A rejected order shows its reason on the Planner's Materials to buy screen, under Order requests and on the item's row.
- Deciding the same order twice gives a clear message and changes nothing.
- A Planner can't approve, even by calling the action directly.
- Tests cover the above in `src/server/services/po-approval.int.test.ts`, and `npm test`, `npm run typecheck` and `npm run lint` pass.

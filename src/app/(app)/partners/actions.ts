"use server";

import { redirect } from "next/navigation";
import { can } from "@/server/auth/permissions";
import { requirePermission, requireUser, runAction } from "@/server/auth/guard";
import { DomainError } from "@/server/services/inventory";
import { createCustomer, createSupplier, removeCustomer, removeSupplier, setActive, updateCustomer, updateSupplier } from "@/server/services/masters";
import { decidePrice, proposePrice, withdrawPrice } from "@/server/services/prices";
import { dateField } from "@/server/line-form";
import { pushAfter } from "@/server/push";
import { uploadFrom } from "@/server/upload-form";
import { db } from "@/server/db";
import { rupees } from "@/lib/price-history";
import { nameOf } from "@/server/names";

// Each action re-checks the permission itself: the page-level check does not cover server actions.

type Kind = "supplier" | "customer";
const kindOf = (f: FormData): Kind => (f.get("kind") === "supplier" ? "supplier" : "customer");
const list = (kind: Kind) => `/partners?tab=${kind}s`;
const raw = (f: FormData) => Object.fromEntries(f.entries());
/** Where the form says it was opened from, only ever one of our own pages. */
const back = (f: FormData, otherwise: string) => {
  const s = String(f.get("back") ?? "");
  return /^\/(partners|dashboard)(\/prices)?(\?|$)/.test(s) ? s : otherwise;
};

export async function addPartner(f: FormData) {
  await requirePermission("partners.manage");
  const kind = kindOf(f);
  let id = "";
  return runAction(() => `${list(kind)}&id=${id}`, `${String(f.get("name") ?? "").trim()} added.${kind === "supplier" ? " Next, list what they supply." : ""}`, async () => {
    id = (await (kind === "supplier" ? createSupplier(raw(f)) : createCustomer(raw(f)))).id;
  }, list(kind));
}

export async function savePartner(f: FormData) {
  await requirePermission("partners.manage");
  const kind = kindOf(f), id = String(f.get("id"));
  return runAction(back(f, list(kind)), `Details of ${String(f.get("name") ?? "").trim()} saved.`, async () => {
    await (kind === "supplier" ? updateSupplier(id, raw(f)) : updateCustomer(id, raw(f)));
  });
}

export async function removePartner(f: FormData) {
  await requirePermission("partners.manage");
  const kind = kindOf(f), id = String(f.get("id"));
  let outcome = "";
  return runAction(list(kind), () => outcome, async () => {
    const what = await nameOf[kind](id);
    const r = await (kind === "supplier" ? removeSupplier(id) : removeCustomer(id));
    outcome = r === "deleted" ? `${what} deleted.` : `${what} has order history, so it was made inactive instead. Reactivate it any time.`;
  });
}

export async function reactivatePartner(f: FormData) {
  await requirePermission("partners.manage");
  const kind = kindOf(f);
  const what = await nameOf[kind](f.get("id"));
  return runAction(back(f, list(kind)), `${what} is active again.`, async () => { await setActive(kind, String(f.get("id")), true); });
}

// ───────── Prices ─────────

export async function askPrice(f: FormData) {
  const side = f.get("side") === "SELL" ? "SELL" as const : "BUY" as const;
  const user = await requirePermission(side === "BUY" ? "price.buy" : "price.sell");
  const what = await nameOf.item(f.get("itemId"));
  return runAction(back(f, "/partners"), `New price for ${what} (${rupees(Number(f.get("price")))}) sent to the admin. Nothing changes until it is approved.`, async () => {
    const start = dateField(f.get("effectiveFrom"));
    if (!start) throw new DomainError("Pick the date the new price starts.", ["effectiveFrom"]);
    const itemId = String(f.get("itemId"));
    const c = await proposePrice({
      side, itemId, supplierId: side === "BUY" ? String(f.get("supplierId")) : null,
      customerId: side === "SELL" && f.get("scope") !== "standard" ? String(f.get("customerId")) : null,
      price: String(f.get("price") ?? "").trim() === "" ? NaN : Number(f.get("price")), effectiveFrom: start, reason: String(f.get("reason") ?? ""),
      attachment: await uploadFrom(f, "attachment"), by: { id: user.id, name: user.name },
    });
    const item = await db.item.findUnique({ where: { id: itemId }, select: { code: true } });
    pushAfter({ view: "partners", perm: "price.approve", exceptUserId: user.id }, {
      title: "Price change to approve", body: `${item?.code}: ${c.oldPrice === null ? "" : `${rupees(Number(c.oldPrice))} to `}${rupees(Number(c.newPrice))}. ${c.reason}`, url: "/partners/prices", tag: "prices",
    });
  });
}

async function decide(f: FormData, approve: boolean) {
  const user = await requirePermission("price.approve");
  let what = "";
  return runAction(back(f, "/partners/prices"), () => `${what} ${approve ? "approved" : "rejected"}.`, async () => {
    const c = await decidePrice({ id: String(f.get("id")), approve, note: String(f.get("note") ?? ""), by: { id: user.id, name: user.name } });
    const item = await db.item.findUnique({ where: { id: c.itemId }, select: { code: true } });
    what = `Price of ${item?.code}: ${rupees(Number(c.newPrice))}`;
    pushAfter({ view: "partners", perm: c.side === "BUY" ? "price.buy" : "price.sell", exceptUserId: user.id }, {
      title: approve ? "Price change approved" : "Price change rejected", body: `${item?.code}: ${rupees(Number(c.newPrice))}${c.decisionNote ? `. ${c.decisionNote}` : ""}`, url: "/partners/prices", tag: "prices-decided",
    });
  });
}
export async function approvePrice(f: FormData) { return decide(f, true); }
export async function rejectPrice(f: FormData) { return decide(f, false); }

export async function withdraw(f: FormData) {
  const user = await requireUser();
  if (!can(user, "price.buy") && !can(user, "price.sell")) redirect("/dashboard");
  return runAction(back(f, "/partners/prices"), "Price change request withdrawn.", async () => { await withdrawPrice(String(f.get("id")), user.id); });
}

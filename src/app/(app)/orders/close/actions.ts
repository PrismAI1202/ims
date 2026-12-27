"use server";

import { requireAnyPermission, runAction } from "@/server/auth/guard";
import { mayCloseOrders } from "@/server/auth/permissions";
import { DomainError } from "@/server/services/inventory";
import { addProof, checkProof, closeShort, reopenShort, removeProof, type PodPo } from "@/server/services/pod";
import { uploadFrom } from "@/server/upload-form";
import { href } from "@/lib/url";

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const nameOfPo = (p: PodPo) => (p.poNumber ? `PO ${p.poNumber}` : `${p.customer}'s order`);
const signedIn = () => requireAnyPermission("mrp.plan", "dispatch.manage");
const check = (user: Awaited<ReturnType<typeof signedIn>>) => { if (!mayCloseOrders(user)) throw new DomainError("Your role can't add proof of delivery."); };

export async function addProofAction(f: FormData) {
  const user = await signedIn(), key = text(f, "po");
  let said = "", to = "/orders/close";
  return runAction(() => to, () => said, async () => {
    check(user);
    const file = f.get("file");
    const input = { poKey: key, dispatchIds: f.getAll("dispatchId").map(String), number: text(f, "number"), receivedOn: text(f, "receivedOn"), note: text(f, "note"), userId: user.id };
    await checkProof(input); // before the file is stored
    if (!(file instanceof File) || file.size === 0) throw new DomainError("Add the signed proof of delivery: a photo or a PDF.", ["file"]);
    const po = await addProof({ ...input, fileRef: await uploadFrom(f, "file") });
    const left = po.deliveries.filter((d) => !d.proved).length;
    if (po.state !== "closed") to = href("/orders/close", { po: key });
    said = po.state === "closed" ? `${nameOfPo(po)} is closed. Its proof of delivery is saved.`
      : left > 0 ? `Proof saved on ${nameOfPo(po)}. ${left} deliver${left === 1 ? "y still needs" : "ies still need"} one.`
      : `Proof saved on ${nameOfPo(po)}. The order closes when the rest is sent and proved.`;
  }, href("/orders/close", { po: key }));
}

export async function removeProofAction(f: FormData) {
  const user = await signedIn();
  return runAction(href("/orders/close", { po: text(f, "po") }), "Proof removed. Upload the right one.", async () => { check(user); await removeProof(text(f, "id"), user.id); });
}

export async function closeShortAction(f: FormData) {
  const user = await signedIn(), key = text(f, "po");
  let said = "";
  return runAction(href("/orders/close", { po: key }), () => said, async () => {
    check(user);
    const { po, jobs } = await closeShort({ poKey: key, note: text(f, "note"), userId: user.id });
    said = `${nameOfPo(po)} ${po.state === "closed" ? "is closed" : "ends at what was sent. Upload the proof of delivery to close it"}. ${po.short!.parts.toLocaleString("en-IN")} parts are no longer ordered.${jobs ? ` ${jobs} job${jobs === 1 ? " is" : "s are"} still on the machine plan for it: take ${jobs === 1 ? "it" : "them"} off, or let ${jobs === 1 ? "it" : "them"} run for stock.` : ""}`;
  });
}
export async function reopenShortAction(f: FormData) {
  const user = await signedIn(), key = text(f, "po");
  return runAction(href("/orders/close", { po: key }), "The order is open again, with everything that was still to be sent.", async () => { check(user); await reopenShort(key, user.id); });
}

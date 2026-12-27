"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import { requirePermission, runAction } from "@/server/auth/guard";
import { DomainError } from "@/server/services/inventory";
import { issueLotsOnSlip } from "@/server/services/issue-desk";
import { readBagTags } from "@/lib/bag-picks";
import { returnMaterial } from "@/server/services/returns";
import { num } from "@/server/names";

// The Issue desk is one flow with three owners: production raises an MR slip on Material requests (request.create, requests/actions.ts), the store issues it FIFO on an issue
// slip (stock.issue), and what isn't used comes back to the store it came from (material.return). Each action re-checks its own permission.
const BACK = "/issue-desk";
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/**
 * Issues an MR slip on one issue slip. Each ticked lot posts as `pick` = "lineId|lot|bin" with its quantity in `q_<same>` and the bags
 * scanned or typed for it in `bags_<same>` (optional; they leave first and print on the slip); a line that
 * leaves FIFO says why in `fifo_<lineId>`, and one that goes over the request in `variance_<lineId>` (both logged on the slip).
 */
export async function issueSlip(formData: FormData) {
  const user = await requirePermission("stock.issue");
  const requestId = str(formData, "requestId");
  let slip = "", left: string[] = [];
  return runAction(`${BACK}?issued=${requestId}`, () => left.length === 0
    ? `Issue slip ${slip} made. Everything asked for is issued. Anything over the request (an opened sack) is under Returns.`
    : `Issue slip ${slip} made. Still to issue: ${left.join(", ")}. The request stays in the list as Partly issued until the rest goes out.`, async () => {
    const picks = formData.getAll("pick").map(String).flatMap((key) => {
      const qty = Number(formData.get(`q_${key}`));
      if (!(qty > 0)) return [];
      const [requestLineId, lotNumber, locationCode] = key.split("|");
      const why = (k: string) => { const v = str(formData, `${k}_${requestLineId}`); return v === "Other…" ? str(formData, `${k}Note_${requestLineId}`) : v; };
      return [{ requestLineId, lotNumber, locationCode, qty, bags: readBagTags(str(formData, `bags_${key}`)), fifoOverrideReason: why("fifo") || undefined, varianceReason: why("variance") || undefined, userId: user.id }];
    });
    if (picks.length === 0) throw new DomainError("Tick at least one lot and give it a quantity.");
    slip = (await issueLotsOnSlip(picks)).slipNumber;
    revalidatePath("/", "layout"); // the menu shows how many slips can be issued
    const lines = await db.materialRequestLine.findMany({ where: { requestId }, include: { item: { select: { code: true, uom: true } } } });
    left = lines.map((l) => ({ l, qty: Math.round((Number(l.qty) - Number(l.issuedQty)) * 1000) / 1000 })).filter((x) => x.qty > 0).map(({ l, qty }) => `${l.item.code} ${qty.toLocaleString("en-IN")} ${l.item.uom}`);
  });
}

/** Takes back what is left of an issue slip (the rest of a sack, unused inserts) into a bin of the store it came from. */
export async function takeBack(formData: FormData) {
  const user = await requirePermission("material.return");
  return runAction(BACK + "?tab=returns", `${num(Number(formData.get("qty") || 0))} of ${str(formData, "lot")} put away in ${str(formData, "bin")}.`, async () => {
    const reason = str(formData, "reason") === "Other…" ? str(formData, "reasonNote") : str(formData, "reason");
    await returnMaterial({
      lotNumber: str(formData, "lot"), locationCode: str(formData, "bin"), qty: Number(formData.get("qty") || 0),
      note: [str(formData, "slip") && `Issue slip ${str(formData, "slip")}`, reason].filter(Boolean).join(" · "), slip: str(formData, "slip") || undefined, userId: user.id,
    });
  });
}

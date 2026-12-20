"use server";

import { pushAfter } from "@/server/push";
import { requirePermission, requireView, runAction } from "@/server/auth/guard";
import { can } from "@/server/auth/permissions";
import { holdProduct, holdRecall, type HoldResult } from "@/server/services/trace-recall";
import { traceHref } from "@/lib/trace";

const lots = (k: number, what: string) => `${k.toLocaleString("en-IN")} ${what} lot${k === 1 ? "" : "s"}`;
const said = (r: HoldResult) => [
  `On hold: ${[r.products.length ? lots(r.products.length, "product") : "", r.materials.length ? lots(r.materials.length, "material") : ""].filter(Boolean).join(" and ")}.`,
  r.products.length ? "Products can't be dispatched until released at PDI." : "", r.materials.length ? "Material can't be issued until it passes IQC again." : "",
  r.loading.length ? `NOT held, because they are being loaded: ${r.loading.slice(0, 5).join(", ")}${r.loading.length > 5 ? ` and ${r.loading.length - 5} more` : ""}. Unload them first.` : "",
].filter(Boolean).join(" ");

/** QA stops one finished-goods lot, or everything a recall found that hasn't left. */
export async function holdAction(fd: FormData) {
  await requireView("trace");
  const user = await requirePermission("pdi.release");
  const code = String(fd.get("code") ?? ""), lot = String(fd.get("lot") ?? ""), reason = String(fd.get("reason") ?? "");
  let done: HoldResult = { products: [], materials: [], loading: [] };
  return runAction(() => traceHref(code, lot ? { lot: String(fd.get("pick") ?? ""), po: String(fd.get("po") ?? ""), part: String(fd.get("part") ?? "") } : { view: String(fd.get("view") ?? "") }), () => said(done), async () => {
    done = lot ? await holdProduct({ lotNumber: lot, reason, userId: user.id })
      : await holdRecall({ code, reason, regrind: fd.get("regrind") === "1", materials: can(user, "qc.inspect"), userId: user.id });
    const payload = { title: "QA hold", body: `${lot || code}: ${reason}`.slice(0, 180), url: traceHref(lot || code) };
    pushAfter({ view: "quality", exceptUserId: user.id }, payload);
    pushAfter({ view: "stock", exceptUserId: user.id }, payload);
  }, "/trace");
}

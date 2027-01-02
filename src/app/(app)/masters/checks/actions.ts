"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { removeDefaultCheck, saveDefaultCheck } from "@/server/services/default-checks";
import { DomainError } from "@/server/services/inventory";
import { isPresetStage } from "@/lib/qc-presets";

/** The list as it was filtered; only that list is taken. */
const listOf = (f: FormData) => { const b = String(f.get("back") ?? ""); return /^\/masters\/checks(\?|$)/.test(b) ? b : "/masters/checks"; };

export async function saveCheckAction(f: FormData) {
  const user = await requirePermission("masters.manage");
  let name = "";
  return runAction(listOf(f), () => `Default check ${name} saved.`, async () => {
    let p: Record<string, unknown>;
    try { p = JSON.parse(String(f.get("payload") ?? "")); } catch { throw new DomainError("The check could not be read. Refresh the page and try again."); }
    const r = await saveDefaultCheck({ id: p.id ? String(p.id) : undefined, label: String(p.label ?? ""), stages: Array.isArray(p.stages) ? p.stages.filter(isPresetStage) : [], check: p.check, userId: user.id });
    name = r.label;
  });
}

export async function removeCheckAction(f: FormData) {
  await requirePermission("masters.manage");
  let name = "";
  return runAction(listOf(f), () => `Default check ${name} removed. Presets that have it keep it.`, async () => { name = await removeDefaultCheck(String(f.get("id") ?? "")); });
}

"use server";

import { requirePermission, runAction } from "@/server/auth/guard";
import { DomainError } from "@/server/services/inventory";
import { removePreset, savePreset } from "@/server/services/qc-presets";
import { count } from "@/server/names";
import { isPresetStage } from "@/lib/qc-presets";

const LIST = "/masters/presets";
/** Back to the item the preset was made for, or the list. Only a Materials address is taken. */
const backOf = (f: FormData) => { const s = String(f.get("back") ?? ""); return s === "/masters" || /^\/masters[/?]/.test(s) ? s : LIST; };

async function save(f: FormData, draft: boolean) {
  const user = await requirePermission("masters.manage");
  let message = "";
  return runAction(draft ? LIST : backOf(f), () => message, async () => {
    let p: Record<string, unknown>;
    try { p = JSON.parse(String(f.get("payload") ?? "")); } catch { throw new DomainError("The preset could not be read. Refresh the page and try again."); }
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
    const r = await savePreset({ id: p.id ? String(p.id) : undefined, name: String(p.name ?? ""), stages: list(p.stages).filter(isPresetStage), categories: list(p.categories), sampling: p.sampling, needsCoa: p.needsCoa === true, checks: p.checks, draft, itemIds: list(p.itemIds), userId: user.id });
    message = draft ? `${r.name} kept as a draft. It isn't used at QC until you save it.` : `Preset ${r.name} saved. ${r.tagged ? `${count(r.tagged, "item")} ${r.tagged === 1 ? "follows" : "follow"} it.` : "Tag it to items so it is used."}`;
  }, LIST);
}
export const savePresetAction = async (f: FormData) => save(f, false);
export const draftPresetAction = async (f: FormData) => save(f, true);

export async function removePresetAction(f: FormData) {
  await requirePermission("masters.manage");
  let message = "";
  return runAction(LIST, () => message, async () => {
    const r = await removePreset(String(f.get("id") ?? ""));
    message = `Preset ${r.name} removed.${r.items ? ` ${count(r.items, "item")} ${r.items === 1 ? "goes" : "go"} back to the standard checks.` : ""} Old reports stay as they were.`;
  });
}

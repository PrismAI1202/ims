"use server";

import { db } from "@/server/db";
import { requirePermission, runAction } from "@/server/auth/guard";
import { DomainError } from "@/server/services/inventory";
import { BOM_STAGES, isBlend, kindForCategory, type BomAltInput, type BomLineInput, type BomStage } from "@/server/services/bom-math";

/** The stage posted for a material row: one of ours, else none (the kind's usual step). */
const stageOf = (v: string | undefined): BomStage | undefined => BOM_STAGES.find((s) => s.key === v)?.key;
import { saveBom } from "@/server/services/production";
import { makeRequestedPart } from "@/server/services/part-requests";
import { tellPoPlanner } from "@/server/part-request-push";
import { removeBomDraft, saveBomDraft } from "@/server/services/bom-drafts";
import { duplicateBom, type CopyTarget } from "@/server/services/bom-copy";
import { saveMasterBom, type SaveMasterInput } from "@/server/services/master-bom";
import type { MasterPayload } from "@/components/bom/master-bom-form";
import { count, nameOf } from "@/server/names";

// Saving a BOM from the editor (components/bom-form.tsx), new or edited, with its alternates. On success it opens the BOM.

// Where to return when something goes wrong, so the editor stays open with the message (a form field, kept inside /bom).
const backTo = (v: FormDataEntryValue | null, fallback: string) => {
  const s = String(v ?? "");
  return s.startsWith("/bom") ? s : fallback;
};

/** The most stand-ins may replace of a material (`altPct_<material>`), in % of it; empty: any amount. */
const gradePct = (f: FormData, forItemId: string) => { const v = String(f.get(`altPct_${forItemId}`) ?? "").trim(); return v === "" || Number(v) === 100 ? null : Number(v); };

/** The alternates as the editor posts them: ticked grades as "materialId|gradeId", regrind rows as three repeated fields in order. */
function readAlternates(f: FormData): BomAltInput[] {
  const grades = f.getAll("altGrade").map(String).map((k) => k.split("|")).filter(([a, b]) => a && b)
    .map(([forItemId, gradeId]): BomAltInput => ({ kind: "GRADE", forItemId, gradeId, maxPct: gradePct(f, forItemId) }));
  const fors = f.getAll("altRegrindFor").map(String), items = f.getAll("altRegrindItem").map(String), pcts = f.getAll("altRegrindPct").map(String);
  const regrind = fors.map((forItemId, i): BomAltInput => ({ kind: "REGRIND", forItemId, itemId: items[i] ?? "", maxPct: Number(pcts[i] || 0) }));
  if (regrind.some((r) => r.kind === "REGRIND" && !r.itemId)) throw new DomainError("Choose the regrind for each regrind row, or remove the row.");
  return [...grades, ...regrind];
}

export async function saveBomAction(formData: FormData) {
  const user = await requirePermission("bom.manage");
  let msg = "BOM saved.", id = "";
  return runAction(() => `/bom/${id}`, () => msg, async () => {
    // One itemId and one value per material row, in row order, however many rows the form had.
    const ids = formData.getAll("itemId").map(String), values = formData.getAll("value").map(String), sups = formData.getAll("supplierId").map(String), stages = formData.getAll("stage").map(String);
    const wanted = ids.map((itemId, i) => ({ itemId, value: Number(values[i] || 0), supplierId: sups[i] ?? "", stage: stageOf(stages[i]) })).filter((r) => r.itemId);
    const items = await db.item.findMany({ where: { id: { in: wanted.map((w) => w.itemId) } } });
    const lines: BomLineInput[] = wanted.map((w) => {
      const kind = kindForCategory(items.find((i) => i.id === w.itemId)?.category ?? "");
      if (!kind) throw new DomainError("That item type can't be used in a BOM.");
      return isBlend(kind) ? { itemId: w.itemId, kind, pct: w.value, supplierId: w.supplierId, stage: w.stage } : { itemId: w.itemId, kind, qtyPerPart: w.value, supplierId: w.supplierId, stage: w.stage };
    });
    const qty = String(formData.get("defaultQty") ?? "").trim();
    const bom = {
      mouldId: String(formData.get("mouldId")), partWeightG: Number(formData.get("partWeightG")), lines, alternates: readAlternates(formData),
      model: String(formData.get("model") ?? ""), defaultQty: qty ? Number(qty) : null, customerIds: formData.getAll("customerId").map(String),
    };
    const requestId = String(formData.get("requestId") ?? "");
    if (requestId) { // one the planner asked for: the product is made with it when we don't have it yet
      const made = await makeRequestedPart({ ...bom, requestId, name: String(formData.get("partName") ?? ""), userName: user.name });
      id = made.bomId;
      msg = `BOM saved for ${made.code}. The planner can confirm the customer PO now.`;
      tellPoPlanner(made.code, {}, user);
    } else {
      id = (await saveBom({ ...bom, fgItemId: String(formData.get("fgItemId")) })).id;
      msg = `BOM saved for ${await nameOf.item(formData.get("fgItemId"))}: ${count(lines.length, "material")}.`;
    }
    const draftId = String(formData.get("draftId") ?? "");
    if (draftId) await db.bomDraft.deleteMany({ where: { id: draftId } });
  }, backTo(formData.get("back"), "/bom?new=1"));
}

/** The editor's fields as typed, for a draft: nothing is checked except that there is a part to keep it under. */
function readDraft(f: FormData) {
  const ids = f.getAll("itemId").map(String), values = f.getAll("value").map(String), sups = f.getAll("supplierId").map(String), stages = f.getAll("stage").map(String);
  const grades = f.getAll("altGrade").map(String).map((k) => k.split("|")).filter(([a, b]) => a && b).map(([forItemId, gradeId]) => ({ kind: "GRADE" as const, forItemId, gradeId, maxPct: gradePct(f, forItemId) }));
  const fors = f.getAll("altRegrindFor").map(String), rgs = f.getAll("altRegrindItem").map(String), pcts = f.getAll("altRegrindPct").map(String);
  return {
    fgItemId: String(f.get("fgItemId") ?? "") || undefined, mouldId: String(f.get("mouldId") ?? "") || undefined,
    partWeightG: Number(f.get("partWeightG")) || undefined, model: String(f.get("model") ?? ""), defaultQty: Number(f.get("defaultQty")) || null,
    customerIds: f.getAll("customerId").map(String),
    lines: ids.map((itemId, i) => ({ itemId, value: Number(values[i] || 0), supplierId: sups[i] || null, stage: stageOf(stages[i]) })).filter((l) => l.itemId),
    alternates: [...grades, ...fors.map((forItemId, i) => ({ kind: "REGRIND" as const, forItemId, itemId: rgs[i] ?? "", maxPct: Number(pcts[i] || 0) })).filter((a) => a.itemId)],
    requestId: String(f.get("requestId") ?? "") || undefined,
  };
}

/** "Save as draft" in the BOM editor: keeps what is typed, to finish later from the drafts on the BOMs list. */
export async function saveBomDraftAction(formData: FormData) {
  const user = await requirePermission("bom.manage");
  let what = "";
  return runAction("/bom", () => `Draft of ${what || "a BOM"} saved. Finish it from Drafts on this list.`, async () => {
    const data = readDraft(formData);
    const fg = data.fgItemId ? await db.item.findUnique({ where: { id: data.fgItemId } }) : null;
    const request = data.requestId ? await db.partRequest.findUnique({ where: { id: data.requestId } }) : null;
    const code = fg?.code ?? request?.code ?? "", name = fg?.name ?? (String(formData.get("partName") ?? "") || request?.name || "");
    what = code || name;
    await saveBomDraft({ id: String(formData.get("draftId") ?? "") || undefined, kind: "PART", fgItemId: fg?.id ?? null, code, name, data, createdBy: user.name });
  }, backTo(formData.get("back"), "/bom?new=1"));
}

/** What the master editor posts, turned into what the service takes. */
function readMaster(f: FormData): { payload: MasterPayload; input: SaveMasterInput } {
  let payload: MasterPayload;
  try { payload = JSON.parse(String(f.get("payload") ?? "")); } catch { throw new DomainError("The form didn't come through. Reload the page and try again."); }
  const num = (v: string) => Number(String(v).replace(/,/g, ""));
  return {
    payload,
    input: {
      fgItemId: payload.newAssembly ? undefined : payload.fgItemId, newAssembly: payload.newAssembly ?? undefined,
      model: payload.model, defaultQty: payload.defaultQty ? num(payload.defaultQty) : null, customerIds: payload.customerIds,
      lines: [
        ...payload.parts.filter((p) => p.mode === "pick" && p.itemId).map((p) => ({ itemId: p.itemId, qty: num(p.qty) })),
        ...payload.materials.filter((m) => m.itemId).map((m) => ({ itemId: m.itemId, qty: num(m.qty), supplierId: m.supplierId || null })),
      ],
      alternates: payload.alternates && payload.materials.filter((m) => m.itemId).flatMap((m) => payload.alternates!.grades.map((k) => k.split("|")).filter(([forItemId]) => forItemId === m.itemId)
        .map(([forItemId, gradeId]) => { const v = payload.alternates!.limits[forItemId]; return { forItemId, gradeId, maxPct: v === undefined || Number(v) === 100 ? null : Number(v) }; })),
      newParts: payload.parts.filter((p) => p.mode === "new").map((p) => ({ code: p.code, name: p.name, qty: num(p.qty) })),
    },
  };
}

export async function saveMasterAction(formData: FormData) {
  const user = await requirePermission("bom.manage");
  let id = "", what = "";
  return runAction(() => `/bom/master/${id}`, () => `Master BOM saved for ${what}.`, async () => {
    const { input } = readMaster(formData);
    const saved = await saveMasterBom({ ...input, userName: user.name });
    id = saved.id; what = await nameOf.item(saved.fgItemId);
    const draftId = String(formData.get("draftId") ?? "");
    if (draftId) await db.bomDraft.deleteMany({ where: { id: draftId } });
  }, backTo(formData.get("back"), "/bom?master=new"));
}

export async function saveMasterDraftAction(formData: FormData) {
  const user = await requirePermission("bom.manage");
  let what = "";
  return runAction("/bom", () => `Draft of ${what || "a master BOM"} saved. Finish it from Drafts on this list.`, async () => {
    const { payload } = readMaster(formData);
    const fg = !payload.newAssembly && payload.fgItemId ? await db.item.findUnique({ where: { id: payload.fgItemId } }) : null;
    const code = fg?.code ?? payload.newAssembly?.code ?? "", name = fg?.name ?? payload.newAssembly?.name ?? "";
    what = code || name;
    await saveBomDraft({ id: String(formData.get("draftId") ?? "") || undefined, kind: "MASTER", fgItemId: fg?.id ?? null, code, name, data: payload as never, note: "Master BOM", createdBy: user.name });
  }, backTo(formData.get("back"), "/bom?master=new"));
}

export async function removeDraftAction(formData: FormData) {
  await requirePermission("bom.manage");
  const what = await nameOf.bomDraft(formData.get("id"));
  return runAction("/bom", `Draft of ${what || "the BOM"} deleted.`, () => removeBomDraft(String(formData.get("id"))));
}

/** "Duplicate" on a BOM: a draft copy of it for each part picked or named (colour and customer variants), to change and save. */
export async function duplicateBomAction(formData: FormData) {
  const user = await requirePermission("bom.manage");
  const from = String(formData.get("fromFgItemId") ?? "");
  const codes = formData.getAll("newCode").map(String), names = formData.getAll("newName").map(String);
  const to: CopyTarget[] = [
    ...formData.getAll("toItemId").map((v) => ({ fgItemId: String(v) })),
    ...codes.map((code, i) => ({ code, name: names[i] ?? "" })).filter((p) => p.code.trim() || p.name.trim()),
  ];
  let msg = "";
  return runAction("/bom", () => msg, async () => {
    const made = await duplicateBom({ fromFgItemId: from, to, userName: user.name }, db);
    msg = `${made.length} draft${made.length === 1 ? "" : "s"} made (${made.map((m) => m.code).join(", ")}). Open each below, change what differs, and save it.`;
  });
}

"use server";

import { db } from "@/server/db";
import { requirePermission, runAction } from "@/server/auth/guard";
import { DomainError } from "@/server/services/inventory";
import { isBlend, kindForCategory, type BomAltInput, type BomLineInput } from "@/server/services/bom-math";
import { saveBom } from "@/server/services/production";
import { makeRequestedPart } from "@/server/services/part-requests";
import { tellPoPlanner } from "@/server/part-request-push";
import { removeBomDraft, saveBomDraft } from "@/server/services/bom-drafts";
import { saveMasterBom, type SaveMasterInput } from "@/server/services/master-bom";
import type { MasterPayload } from "@/components/bom/master-bom-form";

// Saving a BOM from the editor (components/bom-form.tsx), new or edited, with its alternates. On success it opens the BOM.

// Where to return when something goes wrong, so the editor stays open with the message (a form field, kept inside /bom).
const backTo = (v: FormDataEntryValue | null, fallback: string) => {
  const s = String(v ?? "");
  return s.startsWith("/bom") ? s : fallback;
};

/** The alternates as the editor posts them: ticked grades as "materialId|gradeId", regrind rows as three repeated fields in order. */
function readAlternates(f: FormData): BomAltInput[] {
  const grades = f.getAll("altGrade").map(String).map((k) => k.split("|")).filter(([a, b]) => a && b)
    .map(([forItemId, gradeId]): BomAltInput => ({ kind: "GRADE", forItemId, gradeId }));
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
    const ids = formData.getAll("itemId").map(String), values = formData.getAll("value").map(String), sups = formData.getAll("supplierId").map(String);
    const wanted = ids.map((itemId, i) => ({ itemId, value: Number(values[i] || 0), supplierId: sups[i] ?? "" })).filter((r) => r.itemId);
    const items = await db.item.findMany({ where: { id: { in: wanted.map((w) => w.itemId) } } });
    const lines: BomLineInput[] = wanted.map((w) => {
      const kind = kindForCategory(items.find((i) => i.id === w.itemId)?.category ?? "");
      if (!kind) throw new DomainError("That item type can't be used in a BOM.");
      return isBlend(kind) ? { itemId: w.itemId, kind, pct: w.value, supplierId: w.supplierId } : { itemId: w.itemId, kind, qtyPerPart: w.value, supplierId: w.supplierId };
    });
    const qty = String(formData.get("defaultQty") ?? "").trim();
    const bom = {
      mouldId: String(formData.get("mouldId")), partWeightG: Number(formData.get("partWeightG")), lines, alternates: readAlternates(formData), secPerPart: Number(formData.get("secPerPart")),
      model: String(formData.get("model") ?? ""), defaultQty: qty ? Number(qty) : null, customerIds: formData.getAll("customerId").map(String),
    };
    const requestId = String(formData.get("requestId") ?? "");
    if (requestId) { // one the planner asked for: the product is made with it when we don't have it yet
      const made = await makeRequestedPart({ ...bom, requestId, name: String(formData.get("partName") ?? ""), userName: user.name });
      id = made.bomId;
      msg = `BOM saved for ${made.code}. The planner can confirm the customer PO now.`;
      tellPoPlanner(made.code, {}, user);
    } else id = (await saveBom({ ...bom, fgItemId: String(formData.get("fgItemId")) })).id;
    const draftId = String(formData.get("draftId") ?? "");
    if (draftId) await db.bomDraft.deleteMany({ where: { id: draftId } });
  }, backTo(formData.get("back"), "/bom?new=1"));
}

/** The editor's fields as typed, for a draft: nothing is checked except that there is a part to keep it under. */
function readDraft(f: FormData) {
  const ids = f.getAll("itemId").map(String), values = f.getAll("value").map(String), sups = f.getAll("supplierId").map(String);
  const grades = f.getAll("altGrade").map(String).map((k) => k.split("|")).filter(([a, b]) => a && b).map(([forItemId, gradeId]) => ({ kind: "GRADE" as const, forItemId, gradeId }));
  const fors = f.getAll("altRegrindFor").map(String), rgs = f.getAll("altRegrindItem").map(String), pcts = f.getAll("altRegrindPct").map(String);
  return {
    fgItemId: String(f.get("fgItemId") ?? "") || undefined, mouldId: String(f.get("mouldId") ?? "") || undefined,
    partWeightG: Number(f.get("partWeightG")) || undefined, secPerPart: Number(f.get("secPerPart")) || undefined, model: String(f.get("model") ?? ""), defaultQty: Number(f.get("defaultQty")) || null,
    customerIds: f.getAll("customerId").map(String),
    lines: ids.map((itemId, i) => ({ itemId, value: Number(values[i] || 0), supplierId: sups[i] || null })).filter((l) => l.itemId),
    alternates: [...grades, ...fors.map((forItemId, i) => ({ kind: "REGRIND" as const, forItemId, itemId: rgs[i] ?? "", maxPct: Number(pcts[i] || 0) })).filter((a) => a.itemId)],
    requestId: String(f.get("requestId") ?? "") || undefined,
  };
}

/** "Save as draft" in the BOM editor: keeps what is typed, to finish later from the drafts on the BOMs list. */
export async function saveBomDraftAction(formData: FormData) {
  const user = await requirePermission("bom.manage");
  return runAction("/bom", "Draft saved. Finish it from Drafts on this list.", async () => {
    const data = readDraft(formData);
    const fg = data.fgItemId ? await db.item.findUnique({ where: { id: data.fgItemId } }) : null;
    const request = data.requestId ? await db.partRequest.findUnique({ where: { id: data.requestId } }) : null;
    const code = fg?.code ?? request?.code ?? "", name = fg?.name ?? (String(formData.get("partName") ?? "") || request?.name || "");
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
      newParts: payload.parts.filter((p) => p.mode === "new").map((p) => ({ code: p.code, name: p.name, qty: num(p.qty) })),
    },
  };
}

export async function saveMasterAction(formData: FormData) {
  const user = await requirePermission("bom.manage");
  let id = "";
  return runAction(() => `/bom/master/${id}`, "Master BOM saved.", async () => {
    const { input } = readMaster(formData);
    id = (await saveMasterBom({ ...input, userName: user.name })).id;
    const draftId = String(formData.get("draftId") ?? "");
    if (draftId) await db.bomDraft.deleteMany({ where: { id: draftId } });
  }, backTo(formData.get("back"), "/bom?master=new"));
}

export async function saveMasterDraftAction(formData: FormData) {
  const user = await requirePermission("bom.manage");
  return runAction("/bom", "Draft saved. Finish it from Drafts on this list.", async () => {
    const { payload } = readMaster(formData);
    const fg = !payload.newAssembly && payload.fgItemId ? await db.item.findUnique({ where: { id: payload.fgItemId } }) : null;
    const code = fg?.code ?? payload.newAssembly?.code ?? "", name = fg?.name ?? payload.newAssembly?.name ?? "";
    await saveBomDraft({ id: String(formData.get("draftId") ?? "") || undefined, kind: "MASTER", fgItemId: fg?.id ?? null, code, name, data: payload as never, note: "Master BOM", createdBy: user.name });
  }, backTo(formData.get("back"), "/bom?master=new"));
}

export async function removeDraftAction(formData: FormData) {
  await requirePermission("bom.manage");
  return runAction("/bom", "Draft deleted.", () => removeBomDraft(String(formData.get("id"))));
}

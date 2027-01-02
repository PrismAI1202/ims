"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import { requirePermission, runAction } from "@/server/auth/guard";
import { addGrade, addItemGrades, createGroup, decideGrade, moveGrade, reopenGrade, updateGroup } from "@/server/services/equivalents";
import { DomainError } from "@/server/services/inventory";
import { uploadFrom } from "@/server/upload-form";

const text = (f: FormData, name: string) => String(f.get(name) || "");
const gradeItemIds = (f: FormData) => f.getAll("gradeItemId").map(String).filter(Boolean);
const groupPath = (f: FormData) => `/bom/groups?id=${encodeURIComponent(text(f, "groupId"))}`;
const nameOf = async (gradeId: string) => (await db.equivalentGrade.findUnique({ where: { id: gradeId }, select: { gradeName: true } }))?.gradeName ?? "The grade";

export async function createGroupAction(formData: FormData) {
  const user = await requirePermission("equivalents.manage");
  let id = "";
  const picks = gradeItemIds(formData);
  return runAction(() => `/bom/groups?id=${id}`, picks.length ? `Group created. ${picks.length} grade${picks.length === 1 ? "" : "s"} sent to QA.` : "Group created. Add its first grade.", async () => {
    id = (await createGroup({ name: text(formData, "name"), itemId: text(formData, "itemId"), spec: text(formData, "spec"), gradeItemIds: picks, userId: user.id })).id;
  }, "/bom/groups");
}

export async function updateGroupAction(formData: FormData) {
  await requirePermission("equivalents.manage");
  return runAction(groupPath(formData), `Group ${text(formData, "name").trim()} saved.`, () => updateGroup({ groupId: text(formData, "groupId"), name: text(formData, "name"), spec: text(formData, "spec") }));
}

export async function addFromMastersAction(formData: FormData) {
  const user = await requirePermission("equivalents.manage");
  const ids = gradeItemIds(formData);
  return runAction(groupPath(formData), `${ids.length} grade${ids.length === 1 ? "" : "s"} sent to QA.`, async () => {
    await addItemGrades({ groupId: text(formData, "groupId"), itemIds: ids, userId: user.id });
  });
}

export async function addGradeAction(formData: FormData) {
  const user = await requirePermission("equivalents.manage");
  const gradeName = text(formData, "gradeName").trim(), days = text(formData, "leadTimeDays");
  return runAction(groupPath(formData), `${gradeName} sent to QA.`, async () => {
    await addGrade({
      groupId: text(formData, "groupId"), gradeName, supplierId: text(formData, "supplierId"),
      datasheetRef: await uploadFrom(formData, "datasheet"), trialRef: await uploadFrom(formData, "trial"),
      leadTimeDays: days === "" ? undefined : Number(days), userId: user.id,
    });
  });
}

const DECIDED = { APPROVE_ALL: "approved for all parts", APPROVE_NON_AUTO: "approved for non-automotive parts only", REJECT: "rejected" };

export async function decideGradeAction(formData: FormData) {
  const user = await requirePermission("qc.inspect");
  const gradeId = text(formData, "gradeId"), decision = text(formData, "decision") as keyof typeof DECIDED, name = await nameOf(gradeId);
  return runAction(groupPath(formData), `${name} ${DECIDED[decision]}.`, async () => { await decideGrade({ gradeId, decision, reason: text(formData, "reason"), userId: user.id }); });
}

export async function reopenGradeAction(formData: FormData) {
  const user = await requirePermission("qc.inspect");
  const gradeId = text(formData, "gradeId"), name = await nameOf(gradeId);
  return runAction(groupPath(formData), `${name} is waiting for QA again.`, async () => { await reopenGrade({ gradeId, reason: text(formData, "reason"), userId: user.id }); });
}

/** The arrows call this directly and stay where they are, so it answers with a message instead of redirecting. */
export async function moveGradeAction(gradeId: string, dir: "up" | "down"): Promise<{ error: string } | undefined> {
  await requirePermission("equivalents.manage");
  try {
    await moveGrade({ gradeId: String(gradeId), dir: dir === "down" ? "down" : "up" });
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    revalidatePath("/bom/groups"); // the list was out of date: show it as it is now
    return { error: e.message };
  }
  revalidatePath("/bom/groups");
}

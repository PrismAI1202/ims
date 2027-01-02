import type { ItemCategory, Prisma, PrismaClient } from "@prisma/client";
import { db as defaultDb } from "@/server/db";
import { categoriesFor, cleanChecks, cleanSampling, holding, holdingParts, inOrder, kindsFor, PRESET_STAGES, presetProblems, presetStage, stagesFor, type PresetCheck, type PresetStage, type Sampling } from "@/lib/qc-presets";
import type { CheckAnswer } from "@/lib/qc-checks";
import { DomainError } from "./inventory";

type Db = PrismaClient | Prisma.TransactionClient;

// QC presets: a ready checklist tagged to items once, which the inspector then sees at every lot (Materials, QC presets). An item follows
// at most one preset at each check; without one the check uses the standard list. A draft is used nowhere.

/** The checklist an item follows at a check. */
export interface ActivePreset { id: string; name: string; sampling: Sampling; needsCoa: boolean; checks: PresetCheck[]; /** Changes with every save, so a form opened before it is refused. */ version: string }

export async function presetFor(itemId: string, stage: PresetStage, db: Db = defaultDb): Promise<ActivePreset | null> {
  const p = (await db.qcPresetItem.findUnique({ where: { itemId_stage: { itemId, stage } }, include: { preset: true } }))?.preset;
  return !p || p.draft ? null : { id: p.id, name: p.name, sampling: cleanSampling(p.sampling), needsCoa: p.needsCoa, checks: cleanChecks(p.checks), version: String(p.updatedAt.getTime()) };
}

export interface PresetRef { id: string; name: string; draft: boolean }
export type ItemPresets = Partial<Record<PresetStage, PresetRef>>;
/** The presets of many items, by item and check, for lists. */
export async function presetsOf(itemIds: string[], db: Db = defaultDb): Promise<Map<string, ItemPresets>> {
  const rows = await db.qcPresetItem.findMany({ where: { itemId: { in: [...new Set(itemIds)] } }, include: { preset: { select: { id: true, name: true, draft: true } } } });
  const by = new Map<string, ItemPresets>();
  for (const r of rows) (by.get(r.itemId) ?? by.set(r.itemId, {}).get(r.itemId)!)[r.stage] = r.preset;
  return by;
}

/** Finished goods with something fitted after moulding, by their BOM or master BOM: these pass Final QC too. */
export async function assembledItems(db: Db = defaultDb): Promise<Set<string>> {
  const [lines, masters] = await Promise.all([
    db.bom.findMany({ where: { lines: { some: { stage: "ASSEMBLY", qtyPerPart: { gt: 0 } } } }, select: { fgItemId: true } }), db.masterBom.findMany({ select: { fgItemId: true } }),
  ]);
  return new Set([...lines, ...masters].map((r) => r.fgItemId));
}

/** An assembly isn't moulded as one part, so First QC never sees it: its parts have that check. */
const masterItems = async (db: Db) => new Set((await db.masterBom.findMany({ select: { fgItemId: true } })).map((m) => m.fgItemId));

export interface PresetItem { id: string; code: string; name: string; category: string; stages: PresetStage[]; presets: ItemPresets }
/** Every active item that is checked somewhere, with the checks it goes through and the preset it has at each. */
export async function checkedItems(db: Db = defaultDb): Promise<PresetItem[]> {
  const [items, assembled, masters] = await Promise.all([
    db.item.findMany({ where: { active: true, category: { in: [...categoriesFor("IQC"), "FG"] as ItemCategory[] } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, category: true } }), assembledItems(db), masterItems(db),
  ]);
  const presets = await presetsOf(items.map((i) => i.id), db);
  return items.map((i) => ({ ...i, stages: stagesFor(i.category, assembled.has(i.id)).filter((s) => s !== "FIRST_QC" || !masters.has(i.id)), presets: presets.get(i.id) ?? {} }));
}
/** The checks an item still has no preset for. A draft doesn't count: it isn't used yet. */
export const missingStages = (i: Pick<PresetItem, "stages" | "presets">) => i.stages.filter((s) => !i.presets[s] || i.presets[s]!.draft);

export interface PresetRow { id: string; name: string; stages: PresetStage[]; categories: string[]; sampling: Sampling; needsCoa: boolean; checks: PresetCheck[]; draft: boolean; items: { id: string; code: string; name: string }[]; updatedAt: Date; updatedBy: string | null }
export async function listPresets(db: Db = defaultDb): Promise<PresetRow[]> {
  const rows = await db.qcPreset.findMany({ orderBy: { name: "asc" }, include: { items: { include: { item: { select: { id: true, code: true, name: true } } }, orderBy: { item: { code: "asc" } } } } });
  const who = new Map((await db.user.findMany({ where: { id: { in: rows.flatMap((r) => r.updatedBy ?? []) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id, name: r.name, stages: inOrder(r.stages), categories: r.categories, sampling: cleanSampling(r.sampling), needsCoa: r.needsCoa, checks: cleanChecks(r.checks), draft: r.draft,
    items: [...new Map(r.items.map((i) => [i.itemId, i.item])).values()], updatedAt: r.updatedAt, updatedBy: r.updatedBy ? who.get(r.updatedBy) ?? null : null,
  })).sort((a, b) => PRESET_STAGES.findIndex((s) => s.key === a.stages[0]) - PRESET_STAGES.findIndex((s) => s.key === b.stages[0]));
}

export interface PresetInput { id?: string; name: string; stages: PresetStage[]; categories: string[]; sampling: unknown; needsCoa: boolean; checks: unknown; draft?: boolean; itemIds: string[]; userId?: string }
/**
 * Saves a preset and who follows it: `itemIds` is the whole list. An item that followed another preset at this check follows this one
 * instead, at each of the preset's checks; but one that already follows this preset and was given another at one of them keeps that one.
 * A draft needs only a name and is used nowhere; it never takes an item away from a preset in use.
 */
export async function savePreset(input: PresetInput, db: PrismaClient = defaultDb): Promise<{ id: string; name: string; tagged: number; replaced: number }> {
  const name = input.name.trim(), sampling = cleanSampling(input.sampling), stages = inOrder(input.stages), draft = !!input.draft;
  const checks = cleanChecks(input.checks);
  if (name.length < 3) throw new DomainError("Give the preset a name.", ["name"]);
  const allowed = kindsFor(stages), categories = [...new Set(input.categories)].filter((c) => allowed.includes(c)) as ItemCategory[];
  const wrong = draft ? [] : presetProblems({ name, stages, categories, sampling, checks });
  if (wrong.length) throw new DomainError(wrong.join(" "));
  return db.$transaction(async (tx) => {
    const same = await tx.qcPreset.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(input.id && { id: { not: input.id } }) } });
    if (same) throw new DomainError(`There is already a preset called ${same.name}.`, ["name"]);
    const was = input.id ? await tx.qcPreset.findUnique({ where: { id: input.id }, include: { items: true } }) : null;
    if (input.id && !was) throw new DomainError("This preset was removed by someone else.");
    if (draft && was && !was.draft) throw new DomainError("This preset is in use, so it can't become a draft again. Save it, or remove it.");
    const data = { name, stages, categories, sampling: { ...sampling }, needsCoa: stages.includes("IQC") && input.needsCoa, checks: checks.map((c) => ({ ...c })), draft, updatedBy: input.userId ?? null };
    const preset = was ? await tx.qcPreset.update({ where: { id: was.id }, data }) : await tx.qcPreset.create({ data });

    const ids = [...new Set(input.itemIds)].filter(Boolean);
    const items = await tx.item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, category: true } });
    if (items.length !== ids.length) throw new DomainError("One of the items no longer exists. Refresh the page.");
    const off = items.filter((i) => !categories.includes(i.category));
    if (off.length && !draft) throw new DomainError(`${off.map((i) => i.code).join(", ")} ${off.length === 1 ? "isn't" : "aren't"} a kind of item this preset is for.`);
    const held = new Set((await tx.qcPresetItem.findMany({ where: { itemId: { in: ids }, stage: { in: stages }, presetId: { not: preset.id }, preset: { draft: false } } })).map((x) => `${x.itemId}|${x.stage}`));
    const mine = new Set(was && !was.draft ? was.items.map((x) => x.itemId) : []);
    const rows = items.filter((i) => categories.includes(i.category)).flatMap((i) => stages.map((stage) => ({ itemId: i.id, stage, presetId: preset.id, taken: held.has(`${i.id}|${stage}`) })))
      .filter((x) => !x.taken || !(draft || (mine.has(x.itemId) && was!.stages.includes(x.stage))));
    await tx.qcPresetItem.deleteMany({ where: { OR: [{ presetId: preset.id }, ...stages.map((stage) => ({ stage, itemId: { in: rows.filter((x) => x.stage === stage).map((x) => x.itemId) } }))] } });
    await tx.qcPresetItem.createMany({ data: rows.map(({ itemId, stage, presetId }) => ({ itemId, stage, presetId })) });
    return { id: preset.id, name, tagged: new Set(rows.map((x) => x.itemId)).size, replaced: new Set(rows.filter((x) => x.taken).map((x) => x.itemId)).size };
  });
}

/** Takes a preset away. Its items go back to the standard checklist; old reports keep its name and answers. */
export async function removePreset(id: string, db: PrismaClient = defaultDb) {
  const p = await db.qcPreset.findUnique({ where: { id }, include: { items: { select: { itemId: true } } } });
  if (!p) throw new DomainError("This preset was already removed.");
  await db.qcPreset.delete({ where: { id } });
  return { name: p.name, items: new Set(p.items.map((i) => i.itemId)).size };
}

/** From the item's side: which preset it follows at each check posted. An empty id means none. */
export async function setItemPresetsIn(tx: Prisma.TransactionClient, itemId: string, picks: Partial<Record<PresetStage, string>>) {
  const item = await tx.item.findUniqueOrThrow({ where: { id: itemId }, select: { code: true, category: true } });
  for (const stage of Object.keys(picks) as PresetStage[]) {
    const presetId = picks[stage] || null;
    const now = await tx.qcPresetItem.findUnique({ where: { itemId_stage: { itemId, stage } } });
    if ((now?.presetId ?? null) === presetId) continue;
    if (presetId) {
      const p = await tx.qcPreset.findUnique({ where: { id: presetId } });
      if (!p || !p.stages.includes(stage)) throw new DomainError(`Choose a ${presetStage(stage).label} preset from the list.`, [`preset_${stage}`]);
      if (!p.categories.includes(item.category)) throw new DomainError(`${p.name} isn't for this kind of item.`, [`preset_${stage}`]);
    }
    await tx.qcPresetItem.deleteMany({ where: { itemId, stage } });
    if (presetId) await tx.qcPresetItem.create({ data: { itemId, stage, presetId } });
  }
}

/** What a report keeps of the preset it followed. */
export interface PresetUsed { id: string; name: string }
export const presetStamp = (p?: PresetUsed | null) => (p ? { presetId: p.id, presetName: p.name } : {});

/**
 * A failed check that stops the whole lot leaves nothing to pass as good; one that stops the part needs the failed parts counted. `good` is
 * the parts that would pass without a deviation, `off` the rest: accepted on deviation, to regrind or to scrap.
 */
export function checkHolds(checks: CheckAnswer[] | undefined, good: number, off: number) {
  const stops = holding(checks ?? []);
  if (stops.length && good > 0) throw new DomainError(`${stops.map((c) => c.label).join(", ")} failed, and that holds the whole lot: none of it can pass as good.`);
  const parts = holdingParts(checks ?? []);
  if (parts.length && off <= 0) throw new DomainError(`${parts.map((c) => c.label).join(", ")} failed, so the parts that failed can't pass as good. Enter how many, on deviation, to regrind or to scrap.`);
}

"use client";

import { useState } from "react";
import { MultiSelect } from "@/components/ui/multi-select";
import { inputCls } from "@/components/flash";

export interface PickItem { id: string; code: string; name: string; category: string; supplier: string | null }

/**
 * Equivalent groups: the alternate grades as Masters items, picked from a multi-select of the same kind of material. On a new group it
 * also has the group's own item (`items` with `own`), and the choice narrows the list to that item's kind; on an existing group the kind
 * is fixed. Posts one `gradeItemId` per pick. Items with no supplier on file are listed but say so, and the server refuses them.
 */
export function GradeItemsField({ items, own, category, exclude = [] }: {
  items: PickItem[];
  /** New group: the items a group can cover (posted as `itemId`). */ own?: PickItem[];
  /** Existing group: its kind of material. */ category?: string;
  exclude?: string[];
}) {
  const [ownId, setOwnId] = useState(own?.[0]?.id ?? "");
  const [picked, setPicked] = useState<string[]>([]);
  const kind = category ?? own?.find((i) => i.id === ownId)?.category;
  const options = items
    .filter((i) => i.category === kind && i.id !== ownId && !exclude.includes(i.id))
    .map((i) => ({ value: i.id, label: `${i.code} · ${i.name}${i.supplier ? ` · ${i.supplier}` : " · no supplier on file"}` }));
  const kept = picked.filter((id) => options.some((o) => o.value === id));
  return (
    <>
      {own && (
        <label className="text-[13px]">Stock item it covers
          <select name="itemId" required value={ownId} onChange={(e) => setOwnId(e.target.value)} className={inputCls}>
            {own.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
          </select>
        </label>
      )}
      <div className="text-[13px]">
        <MultiSelect label="Alternate grades from Masters" all={options.length ? "None yet (add later)" : "No other material of this kind in Masters"} noun="grades"
          options={options} value={kept} onChange={setPicked} searchable />
        {kept.map((id) => <input key={id} type="hidden" name="gradeItemId" value={id} />)}
      </div>
    </>
  );
}

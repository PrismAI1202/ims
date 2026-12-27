"use client";

import { useState } from "react";
import { MultiSelect } from "@/components/ui/multi-select";

export interface PickItem { id: string; code: string; name: string; category: string; supplier: string | null }

/**
 * Alternate grades as Materials items: a multi-select of the same kind of material (`category`; null until the group's material is
 * chosen). Posts one `gradeItemId` per pick. An item with no supplier on file is listed but can't be ticked, and says why.
 */
export function GradeItemsField({ items, category, exclude }: { items: PickItem[]; category: string | null; exclude: string[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const options = items.filter((i) => i.category === category && !exclude.includes(i.id)).map((i) => ({
    value: i.id, label: `${i.code} · ${i.name}`, hint: i.supplier ?? "No supplier on file. Add one in Materials.", disabled: !i.supplier,
  }));
  const kept = picked.filter((id) => options.some((o) => o.value === id && !o.disabled));
  const label = "Alternate grades from Materials";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span aria-hidden className="text-sm font-medium text-ink-2">{label}</span>
      {options.length === 0
        ? <p className="flex min-h-12 items-center rounded-[10px] border border-line bg-surface-sunken px-3.5 text-[15px] text-ink-2 md:min-h-10">{category ? "No other material of this kind in Materials" : "Choose the material first"}</p>
        : <MultiSelect label={label} hideLabel all="None chosen" noun="grades" options={options} value={kept} onChange={setPicked} searchable />}
      {kept.map((id) => <input key={id} type="hidden" name="gradeItemId" value={id} />)}
    </div>
  );
}

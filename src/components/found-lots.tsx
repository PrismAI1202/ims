"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { ScanField } from "@/components/scan-button";
import { inputCls } from "@/components/flash";
import { cn } from "@/components/ui/cn";

/**
 * Lots found in a bin that the count sheet doesn't list. Hidden until "Add a lot found in this bin" is tapped; each tap adds a row
 * (lot number, scannable, and quantity). Rows post as repeated `extraLot` / `extraQty`, read in order by the count action.
 */
export function FoundLots() {
  const [rows, setRows] = useState<number[]>([]);
  const [next, setNext] = useState(0);
  const add = () => { setRows((r) => [...r, next]); setNext((n) => n + 1); };
  return (
    <div className="space-y-2">
      {rows.map((key, i) => (
        <div key={key} className="grid grid-cols-[minmax(0,1fr)_6.5rem_auto] items-end gap-2">
          <ScanField upper label={`Found lot ${i + 1}`} name="extraLot" title="Scan the lot tag" wrap="block min-w-0 text-xs" autoFocus={i === rows.length - 1} />
          <label className="text-xs">Qty<input name="extraQty" type="number" step="any" min="0" inputMode="decimal" className={cn(inputCls, "text-right font-mono")} /></label>
          <button type="button" onClick={() => setRows((r) => r.filter((k) => k !== key))} aria-label={`Remove found lot ${i + 1}`}
            className="mb-1 flex size-10 items-center justify-center rounded-lg text-ink-3 hover:bg-surface-sunken hover:text-ink">
            <X size={16} aria-hidden />
          </button>
        </div>
      ))}
      <button type="button" onClick={add} className="flex items-center gap-1 text-xs font-semibold text-ink-3 hover:text-accent">
        <Plus size={14} aria-hidden />{rows.length === 0 ? "Add a lot found in this bin that isn't listed" : "Add another lot"}
      </button>
    </div>
  );
}

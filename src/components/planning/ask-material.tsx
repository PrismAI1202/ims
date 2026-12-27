"use client";

import { useState } from "react";
import { ShoppingCart } from "lucide-react";
import { AskStorePanel } from "@/components/ask-store-panel";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";
import type { Ask } from "@/lib/buy-ask";
import { askMaterialAction } from "@/app/(app)/planning/actions";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** "Ask for the missing material" on a part that can't be planned: a look at the request first, then it goes to the store incharge. */
export function AskMaterial({ asks, part, parts, poNumbers, neededBy, today }: { asks: Ask[]; part: { id: string; code: string; name: string }; parts: number; poNumbers: string[]; neededBy: string; today: string }) {
  const [open, setOpen] = useState(false);
  const missing = asks.filter((a) => a.ask > 0);
  if (missing.length === 0) return asks.length ? <p className="text-[13px] font-semibold">Everything missing is already ordered or asked for.</p> : null;
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><ShoppingCart size={16} aria-hidden />Ask for the missing material</Button>
      {open && (
        <AskStorePanel today={today} onClose={() => setOpen(false)}
          about={<>To make <b className="font-semibold">{n(parts)} {part.name}</b> ({part.code}){poNumbers.length > 0 && <> for {poNumbers.join(", ")}</>}. What is already ordered or asked for is taken off.</>}
          hidden={{ fgItemId: part.id, parts: String(parts), poNumbers: JSON.stringify(poNumbers) }}
          rows={missing.map((a) => ({
            itemId: a.itemId, code: a.code, name: a.name, uom: a.uom, qty: String(a.ask), neededBy,
            figures: [{ label: "Needs", value: n(a.need) }, { label: "Free", value: n(a.free) }, { label: "Ordered or asked for", value: n(a.coming) }, ...(a.others > 0 ? [{ label: "Kept for other parts", value: n(a.others) }] : [])],
          }))}
          action={async (data) => { const r = await askMaterialAction(data); if (r) return r; toast(`Asked the store to buy ${missing.map((a) => a.code).join(", ")} for ${part.code}.`); setOpen(false); }} />
      )}
    </>
  );
}

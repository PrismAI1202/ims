"use client";

import { useState } from "react";
import { ScanInput } from "@/components/scan-input";
import { enqueue, newUuid } from "@/lib/offline-queue";
import { toast } from "@/lib/toast";
import { QueueBar, useQueue } from "@/lib/use-queue";

export function TransferForm() {
  const queue = useQueue();
  const [lot, setLot] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [qty, setQty] = useState("");
  const [msg, setMsg] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(qty);
    if (!lot.trim() || !from.trim() || !to.trim() || !(n > 0)) { setMsg("Scan lot, both bins and enter a quantity."); return; }
    await enqueue({ type: "TRANSFER", clientUuid: newUuid(), lotNumber: lot.trim(), fromCode: from.trim(), toCode: to.trim(), qty: n });
    toast(`Saved: move ${n.toLocaleString("en-IN")} of ${lot.trim()} from ${from.trim()} to ${to.trim()}.`);
    setLot(""); setFrom(""); setTo(""); setQty("");
    setMsg("Sending…");
    await queue.sync();
    setMsg("");
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <QueueBar queue={queue} />
      <ScanInput label="Lot tag" value={lot} onChange={setLot} autoFocus />
      <ScanInput label="From bin" value={from} onChange={setFrom} />
      <ScanInput label="To bin" value={to} onChange={setTo} />
      <label className="block text-sm font-medium">Quantity
        <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal"
          className="mt-1 w-full rounded-xl border border-border bg-white px-3.5 py-3 min-h-13 text-base" />
      </label>
      {msg && <p role="status" className="text-sm text-ink-2">{msg}</p>}
      <button className="w-full min-h-13 cursor-pointer rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-hover">Move stock</button>
    </form>
  );
}

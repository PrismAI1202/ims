"use client";

import { useEffect, useState } from "react";
import type { PoAmendmentRow } from "@/server/services/customer-po";
import { Amendment } from "@/components/amendment";
import { SeeAmendments } from "@/components/see-amendments";
import { Badge, Mono } from "@/components/ui";
import { fmtMoment } from "@/lib/plant-time";
import { changePct, pctText, rupees } from "@/lib/price-history";

/** One amendment the customer made to their PO: the parts it added, removed or gave another price. */
export function CustomerPoAmendment({ a }: { a: PoAmendmentRow }) {
  return (
    <Amendment title={`Amendment ${a.number}`} by={a.by} at={fmtMoment(a.at)} reason={a.reason}>
      <ul className="divide-y divide-line border-t border-line text-[13px]">
        {a.changes.map((c) => (
          <li key={c.code} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
            <span><Mono className="font-semibold">{c.code}</Mono> <span className="text-ink-2">{c.name}</span></span>
            <span className="flex items-baseline gap-2 tabular-nums">
              {c.what === "added" && <Badge tone="ok">Added</Badge>}{c.what === "removed" && <Badge tone="danger">Removed</Badge>}
              {c.what === "price" && c.was === null && <span className="text-ink-3">New price</span>}
              {c.was !== null && <s className="text-ink-3"><span className="sr-only">was </span>{rupees(c.was)}</s>}
              {c.now !== null && <b>{rupees(c.now)}</b>}
              {c.was !== null && c.now !== null && <span className="text-ink-3">{pctText(changePct(c.was, c.now))}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Amendment>
  );
}

/** "See amendments" on an opened customer PO. They are fetched when the pop-up opens. */
export function CustomerPoAmendments({ poKey, poNumber, count }: { poKey: string; poNumber: string | null; count: number }) {
  return <SeeAmendments title={`Amendments to PO ${poNumber ?? ""}`} count={count}><Loaded poKey={poKey} /></SeeAmendments>;
}

function Loaded({ poKey }: { poKey: string }) {
  const [rows, setRows] = useState<PoAmendmentRow[] | "error" | null>(null);
  useEffect(() => {
    let gone = false;
    fetch(`/api/v1/customer-po?po=${encodeURIComponent(poKey)}&view=amendments`)
      .then(async (r) => { const body = await r.json(); if (!gone) setRows(r.ok ? body : "error"); })
      .catch(() => { if (!gone) setRows("error"); });
    return () => { gone = true; };
  }, [poKey]);
  if (rows === "error") return <li role="alert" className="text-sm text-danger-ink">Couldn&apos;t load the amendments. Close this and open it again.</li>;
  if (!rows) return <li role="status" className="text-sm text-ink-3">Loading the amendments…</li>;
  return rows.map((a) => <CustomerPoAmendment key={a.id} a={a} />);
}

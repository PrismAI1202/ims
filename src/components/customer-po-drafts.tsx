import Link from "next/link";
import { FileText } from "lucide-react";
import { Badge, Card, Mono } from "@/components/ui";
import type { DraftRow } from "@/server/services/customer-po";

const FEW = 3;
const parts = (n: number) => `${n} part${n === 1 ? "" : "s"}`;
const list = (codes: string[]) => `${codes.slice(0, 3).join(", ")}${codes.length > 3 ? ` and ${codes.length - 3} more` : ""}`;

/** Customer POs saved but not confirmed, with what each one waits for. Shown above the order lists, so a draft is never lost. */
export function CustomerPoDrafts({ drafts, title = "Drafts" }: { drafts: DraftRow[]; title?: string }) {
  if (drafts.length === 0) return null;
  // the ones the planner can finish now come first
  const order = [...drafts].sort((a, b) => Number(b.asked && b.ready) - Number(a.asked && a.ready) || Number(b.rejected.length > 0) - Number(a.rejected.length > 0));
  const row = (d: DraftRow) => (
    <li key={d.id}>
      <Link href={`/demand/po/new?draft=${d.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-2.5 hover:bg-canvas">
        <span className="flex min-w-0 items-center gap-2.5">
          <FileText size={18} aria-hidden className="flex-none text-ink-3" />
          <span className="min-w-0"><Mono className="font-semibold">{d.poNumber}</Mono> <span className="font-semibold">{d.customer}</span>
            <span className="block text-[13px] text-ink-3">{parts(d.parts)}, saved {d.savedAt.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}</span>
            {d.rejected.map((r) => <span key={r.code} className="block text-[13px] text-danger-ink">{r.code}: {r.reason}</span>)}
          </span>
        </span>
        {d.rejected.length > 0 ? <Badge tone="danger">BOM refused</Badge>
          : d.waiting.length > 0 ? <Badge tone="warn">Waiting for BOM: {list(d.waiting)}</Badge>
          : d.ready ? <Badge tone="ok">Ready to confirm</Badge> : <Badge>Not finished</Badge>}
      </Link>
    </li>
  );
  return (
    <Card className="space-y-1">
      <h2 className="px-2 text-[15px] font-semibold">{title} <span className="font-normal text-ink-3">{drafts.length}</span></h2>
      <ul className="divide-y divide-line">{order.slice(0, FEW).map(row)}</ul>
      {order.length > FEW && <details><summary className="cursor-pointer px-2 py-2 text-[13px] font-semibold text-accent">Show {order.length - FEW} more</summary><ul className="divide-y divide-line">{order.slice(FEW).map(row)}</ul></details>}
    </Card>
  );
}

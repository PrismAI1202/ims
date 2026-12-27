import { Badge, Mono } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { rupees } from "@/lib/price-history";
import { lineChanged, orderValue, type RevisionLine } from "@/lib/po-revisions";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const money = (x: number) => rupees(Math.round(x * 100) / 100); // a value, not a unit price: 45000 × 1.36 has a tail in floating point
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** One change in the See amendments pop-up: what, who, when and why, then `children` for how it looks after. */
export function Amendment({ title, by, at, reason, aside, children }: { title: string; by: string | null; at: string; reason?: string | null; aside?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="space-y-2.5 rounded-xl border border-border p-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span><strong>{title}</strong> <span className="text-[13px] text-ink-3">{at}{by && `, by ${by}`}</span></span>
        {aside}
      </div>
      {reason && <p className="text-sm"><span className="text-ink-3">Reason:</span> {reason}</p>}
      {children}
    </li>
  );
}

/** Old value struck through above the new one; a value that stayed is shown once. */
function Change({ was, now }: { was: string | null; now: string | null }) {
  if (was === now) return <>{now ?? "—"}</>;
  return <>{was !== null && <s className="block text-xs text-ink-3"><span className="sr-only">was </span>{was}</s>}{now !== null && <b className="block">{now}</b>}</>;
}

/** The whole order after a change, with what changed marked. */
export function OrderAfter({ lines, caption = "The order after this change", dates = true }: { lines: RevisionLine[]; caption?: string; dates?: boolean }) {
  const costs = lines.some((l) => (l.before ?? l.after)?.price != null);
  const was = orderValue(lines.map((l) => l.before)), now = orderValue(lines.map((l) => l.after));
  const cell = "px-2 py-2 text-right align-top tabular-nums";
  return (
    <div className="overflow-x-auto">
      <table className={cn("w-full text-[13px]", costs && "min-w-[34rem]")}>
        <caption className="pb-1 text-left text-xs font-semibold text-ink-3">{caption}</caption>
        <thead className="text-xs text-ink-3"><tr><th className="px-2 py-1.5 text-left font-semibold">Item</th><th className="px-2 py-1.5 text-right font-semibold">Quantity</th>{costs && <th className="px-2 py-1.5 text-right font-semibold">Price</th>}{dates && <th className="px-2 py-1.5 text-right font-semibold">Delivery</th>}{costs && <th className="px-2 py-1.5 text-right font-semibold">Value</th>}</tr></thead>
        <tbody>
          {lines.map((l) => {
            const v = (f: (s: NonNullable<RevisionLine["before"]>) => string | null) => <Change was={l.before && f(l.before)} now={l.after && f(l.after)} />;
            return (
              <tr key={l.itemId} className={cn("border-t border-line", lineChanged(l) && "bg-warn-bg/60")}>
                <td className="px-2 py-2 align-top"><Mono className="font-semibold">{l.code}</Mono> <span className="text-ink-3">{l.name}</span>{!l.before && <> <Badge tone="ok">Added</Badge></>}{!l.after && <> <Badge tone="danger">Removed</Badge></>}</td>
                <td className={cell}>{v((s) => `${n(s.qty)} ${l.uom}`)}</td>
                {costs && <td className={cell}>{v((s) => (s.price === null ? null : rupees(s.price)))}</td>}
                {dates && <td className={cn(cell, "whitespace-nowrap")}>{v((s) => (s.date ? day(s.date) : "No date"))}</td>}
                {costs && <td className={cell}>{v((s) => (s.price === null ? null : money(s.qty * s.price)))}</td>}
              </tr>
            );
          })}
        </tbody>
        {costs && was !== null && now !== null && (
          <tfoot><tr className="border-t-2 border-line"><td colSpan={dates ? 4 : 3} className="px-2 py-2 font-semibold">Order total</td><td className={cell}><Change was={money(was)} now={money(now)} /></td></tr></tfoot>
        )}
      </table>
    </div>
  );
}

import Link from "next/link";
import { Truck } from "lucide-react";
import { allFrom, orderText, stopped, type Short, type Wait } from "@/lib/plan-materials";
import { fmtDate, fmtDay } from "@/lib/plant-time";
import { cn } from "@/components/ui/cn";

const n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** The materials there isn't enough of for a job. Red when it can't be made without them; amber when only packing or regrind is short. */
export function ShortList({ short, planned = false, links = false, children }: { short: Short[]; /** The person can open supplier orders. */ links?: boolean; /** The job is on the plan already. */ planned?: boolean; children?: React.ReactNode }) {
  const stop = stopped(short), from = stop ? allFrom(short) : null, list = [...short].sort((a, b) => Number(b.stops) - Number(a.stops));
  const notCounted = list.some((s) => s.stops && !s.from && s.orders.length > 0);
  return (
    <div role={stop ? "alert" : "status"} className={cn("space-y-2 rounded-[10px] p-3 text-sm", stop ? "bg-danger-bg text-danger-ink" : "bg-warn-bg text-warn-ink")}>
      <p className="font-semibold">{!stop ? `Packing or regrind is short. The job can still ${planned ? "run" : "be planned"}.` : !planned ? "Can’t be planned: not enough material" : from ? `Starts before its material is in. Move it to ${fmtDay(from)} or later.` : "This job can’t run: not enough material"}</p>
      <ul className="space-y-1.5">
        {list.map((s) => (
          <li key={s.itemId}>
            <span className="flex flex-wrap justify-between gap-x-3"><span><b className="font-semibold">{s.code}</b> {s.name}{stop && !s.stops ? " (doesn’t stop the job)" : ""}</span>
              <span className="tabular-nums">needs {n(s.need)} {s.uom}, {s.have ? n(s.have) : "none"} free</span></span>
            {s.from ? <span className="block text-[13px]">Enough from {fmtDay(s.from)}, once the delivery is in.</span>
              : s.orders.map((o) => <span key={o.po} className="block text-[13px]">{o.why === "asked" ? <>{n(o.qty)} {s.uom} asked for ({o.po}). The store hasn’t ordered it yet.</> : <>{n(o.qty)} {s.uom} ordered, but {links && o.id ? <><Link href={`/purchase/${o.id}`} className="font-semibold underline">{o.po}</Link>{orderText(o).slice(o.po.length)}</> : orderText(o)}.</>}</span>)}
          </li>
        ))}
      </ul>
      <p className="text-[13px]">{notCounted ? "An order counts once the supplier has accepted it with a delivery date." : `Free is what is in the stores, or on an accepted order, and not needed by ${planned ? "an earlier job" : "a job on the plan"}.`}</p>
      {children}
    </div>
  );
}

/** The deliveries a job can't start without. The job fails if one is late, so everyone who opens it sees them. */
export function WaitList({ waits, from }: { waits: Wait[]; /** For a job not planned yet: the day it can start. */ from?: number }) {
  if (waits.length === 0) return null;
  return (
    <div role="status" className="space-y-2 rounded-[10px] bg-warn-bg p-3 text-sm text-warn-ink">
      <p className="flex items-center gap-1.5 font-semibold"><Truck size={16} aria-hidden className="flex-none" />{from ? `Can start from ${fmtDay(from)}, once its material is in` : "Waits for a delivery"}</p>
      <ul className="space-y-1">
        {waits.map((w, i) => (
          <li key={i}><b className="font-semibold">{n(w.qty)} {w.uom} {w.code}</b> {w.name}<span className="block text-[13px]">{w.po ? `${w.po.number} from ${w.po.supplier}, due ${fmtDate(w.po.due)}` : "It is here, but QC or the store still has to finish with it."}</span></li>
        ))}
      </ul>
      <p className="text-[13px]">If this is late, the job can’t run.</p>
    </div>
  );
}

import Link from "next/link";
import { Explain } from "@/components/info-tip";
import { can, canView } from "@/server/auth/permissions";
import type { TodoNeed } from "@/lib/store-todo";
import { cn } from "@/components/ui/cn";
import { storeHomeData } from "./store-data";
import { StoreTodoList } from "./store-todo";
import type { HomeProps } from "./types";

const TONE: Record<string, string> = { danger: "text-danger-ink", warn: "text-warn-ink" };

// The store incharge's Home starts with the work: every slip, delivery and lot that waits for them, most urgent first. Under it, one slim
// row of figures that are not tasks themselves (raw material against its levels, what is out at the machines, what staging holds).
export async function StoreKpis({ user }: HomeProps): Promise<React.ReactNode> {
  const { kpis, todos } = await storeHomeData();
  const may: Record<TodoNeed, boolean> = {
    issue: canView(user, "requests") && can(user, "stock.issue"), receive: canView(user, "grn") && can(user, "grn.create"), store: canView(user, "stock") && can(user, "stock.transfer"),
    rtv: canView(user, "quality") && can(user, "rtv.manage"), return: canView(user, "requests") && can(user, "material.return"), order: canView(user, "orders") && can(user, "po.manage"),
    approve: canView(user, "orders") && can(user, "po.approve"), count: canView(user, "stock") && can(user, "stock.count"), release: canView(user, "stock") && can(user, "stock.transfer"),
  };
  return (
    <div className="space-y-3">
      <StoreTodoList todos={todos.filter((t) => may[t.needs])} />
      <ul aria-label="The stores today" className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-line bg-line lg:grid-cols-4">
        {kpis.filter((k) => k.key !== "wip-release").map((k) => (
          <li key={k.key} className="relative bg-surface">
            <Link href={k.href} className="block h-full px-4 py-2.5 hover:bg-surface-sunken focus-visible:outline-2 focus-visible:-outline-offset-2">
              <span className="flex items-baseline justify-between gap-2"><span className="text-[13px] font-medium text-ink-2">{k.label}</span><b className={cn("font-display text-lg tabular-nums", TONE[k.tone] ?? "text-ink")}>{k.value}</b></span>
              <span className="block text-xs text-ink-3">{k.sub}</span>
            </Link>
            <span className="absolute bottom-2.5 right-2.5 leading-none"><Explain word={k.label} /></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

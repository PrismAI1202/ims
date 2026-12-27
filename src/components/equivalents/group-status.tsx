import { cn } from "@/components/ui/cn";
import type { groupState } from "@/lib/grade-groups";

const INK = { ok: "text-ok-ink", warn: "text-warn-ink", danger: "text-danger-ink" };

/** The one thing to know about a group: a coloured dot and the sentence, so the colour is never the only sign. */
export const GroupStatus = ({ state }: { state: ReturnType<typeof groupState> }) => (
  <span className={cn("inline-flex items-baseline gap-2 text-[15px] font-semibold", INK[state.tone])}><span aria-hidden className="size-2.5 flex-none rounded-full bg-current" />{state.text}</span>
);

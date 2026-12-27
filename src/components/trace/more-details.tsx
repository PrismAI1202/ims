"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { actionButton } from "@/components/action-button";

/** What few people need, one click away. Closed, Tab skips it. Paper always gets it. */
export function MoreDetails({ show = "More details", hide = "Fewer details", defaultOpen = false, children }: { show?: string; hide?: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen), id = useId();
  return (
    <div className="flex flex-col">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={actionButton("text", "-ml-3 self-start whitespace-normal text-left print:hidden")}>
        <ChevronDown size={18} aria-hidden className={cn("flex-none transition-transform duration-250 motion-reduce:transition-none", open && "rotate-180")} />{open ? hide : show}
      </button>
      <div id={id} className={cn("grid transition-[grid-template-rows,visibility] duration-250 ease-out motion-reduce:transition-none print:visible print:grid-rows-[1fr]", open ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]")}>
        <div className="-mx-1 min-h-0 min-w-0 overflow-hidden px-1"><div className="pb-1 pt-2">{children}</div></div>
      </div>
    </div>
  );
}

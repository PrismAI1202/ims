"use client";

import { Dialog as D } from "radix-ui";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { cn } from "./cn";
import { isThemedRoute } from "./themed-routes";

/** An overlay is drawn at the end of the page, outside the app frame, so it has to be kept light itself on a page that is. */
export const useKeptLight = () => { const path = usePathname(); return path && !isThemedRoute(path) ? { "data-theme": "light" } : {}; };

export function Dialog({ open, onOpenChange, title, description, children, actions, wide = false }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: React.ReactNode; children?: React.ReactNode; actions: React.ReactNode;
  /** For something to read, not a question: wider, and what is inside scrolls. */
  wide?: boolean;
}) {
  const light = useKeptLight();
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <div {...light} className="text-ink">
          <D.Overlay className={cn("fixed inset-0 bg-scrim", wide ? "z-50" : "z-40")} />
          <D.Content {...(description ? {} : { "aria-describedby": undefined })}
            className={cn("fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-surface px-4 pb-4 pt-6 text-ink shadow-md", wide && "flex max-h-[calc(100dvh-2rem)] max-w-3xl flex-col")}>
            <D.Title className="text-xl font-semibold">{title}</D.Title>
            {description && <D.Description className="mt-1 text-sm text-ink-3">{description}</D.Description>}
            {children && <div className={cn("mt-3", wide && "min-h-0 flex-1 overflow-y-auto")}>{children}</div>}
            <div className={cn("mt-4 flex gap-2", wide ? "justify-end" : "[&>*]:flex-1")}>{actions}</div>
          </D.Content>
        </div>
      </D.Portal>
    </D.Root>
  );
}

export function Drawer({ open, onOpenChange, overline, title, children, footer, closeLabel = "Close" }: {
  open: boolean; onOpenChange: (o: boolean) => void; overline?: string; title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; closeLabel?: string;
}) {
  const light = useKeptLight();
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <div {...light} className="text-ink">
          <D.Overlay className="fixed inset-0 z-40 hidden bg-scrim md:block" />
          <D.Content aria-describedby={undefined} onEscapeKeyDown={(e) => e.stopPropagation()} // Escape closes only this, not a panel under it
            className="fixed inset-0 z-50 flex flex-col bg-surface text-ink shadow-md md:inset-y-0 md:left-auto md:right-0 md:w-[min(440px,92vw)]">
            <div className="flex items-start justify-between gap-3 border-b border-line p-4">
              <div className="min-w-0">
                {overline && <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ink-3">{overline}</div>}
                <D.Title className="truncate font-mono text-xl font-semibold">{title}</D.Title>
              </div>
              <D.Close aria-label={closeLabel} className="flex size-12 flex-none items-center justify-center rounded-full text-ink-2 hover:bg-surface-sunken md:size-10"><X size={20} aria-hidden /></D.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
            {footer && <div className="flex justify-end gap-2 border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
          </D.Content>
        </div>
      </D.Portal>
    </D.Root>
  );
}

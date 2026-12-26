"use client";

import { Dialog as D } from "radix-ui";
import { X } from "lucide-react";

export function Dialog({ open, onOpenChange, title, description, children, actions }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: React.ReactNode; children?: React.ReactNode; actions: React.ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <D.Content {...(description ? {} : { "aria-describedby": undefined })}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-surface px-4 pb-4 pt-6 text-ink shadow-md">
          <D.Title className="text-xl font-semibold">{title}</D.Title>
          {description && <D.Description className="mt-1 text-sm text-ink-3">{description}</D.Description>}
          {children && <div className="mt-3">{children}</div>}
          <div className="mt-4 flex gap-2 [&>*]:flex-1">{actions}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function Drawer({ open, onOpenChange, overline, title, children, footer, closeLabel = "Close" }: {
  open: boolean; onOpenChange: (o: boolean) => void; overline?: string; title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; closeLabel?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 hidden bg-scrim md:block" />
        <D.Content aria-describedby={undefined}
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
      </D.Portal>
    </D.Root>
  );
}

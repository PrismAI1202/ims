"use client";

import { Drawer } from "vaul";
import { usePortalHome } from "./portal-home";

/** Bottom sheet for phones: drag handle, title, scrolling body, optional footer pinned at the bottom. */
export function Sheet({ open, onOpenChange, title, children, footer }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; children: React.ReactNode; footer?: React.ReactNode;
}) {
  const home = usePortalHome();
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal container={home}>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <Drawer.Content aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-2xl bg-surface text-ink shadow-md outline-none">
          <Drawer.Handle className="mx-auto mb-3 mt-2 h-1 w-10 rounded-full bg-border-strong" />
          <Drawer.Title className="px-4 pb-2 text-xl font-semibold">{title}</Drawer.Title>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
          {footer && <div className="border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

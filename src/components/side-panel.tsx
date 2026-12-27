import { HelpButton } from "@/components/help-panel";
import Link from "next/link";
import { X } from "lucide-react";

/**
 * A panel that slides in over a list from the right (a full-screen sheet on a phone). It is opened by a link that adds a
 * query parameter and closed by a link that removes it, so it survives a reload and needs no client code of its own.
 * A client component that keeps "open" in its own state passes `onClose` instead of `closeHref`.
 * `m-0` keeps a parent's `space-y` from adding a margin that would leave a strip of the page showing under it.
 */
export function SidePanel({ title, subtitle, closeHref, onClose, narrow = false, full = false, modal = false, popup = false, footer, children }: {
  title: string; subtitle?: string; closeHref?: string; onClose?: () => void; narrow?: boolean;
  /** Fills the screen (a small margin on a desktop), for a panel that needs room, like a timeline. */ full?: boolean;
  /** A large window in the middle of the screen (about 88% of it; the whole screen on a phone), for checking a list before sending it. */ modal?: boolean;
  /** A window in the middle of the screen, as tall as its content (the whole screen on a phone), for a form. */ popup?: boolean;
  /** Stays at the bottom, outside the scrolling body (the main buttons). */ footer?: React.ReactNode; children: React.ReactNode;
}) {
  const closeCls = "flex size-11 flex-none items-center justify-center rounded-xl bg-canvas hover:bg-line";
  return (
    <div className="fixed inset-0 z-50 m-0 print:hidden" role="dialog" aria-modal="true" aria-label={title}>
      {onClose
        ? <button type="button" tabIndex={-1} aria-hidden onClick={onClose} className="absolute inset-0 cursor-default bg-black/45" />
        : <Link href={closeHref ?? "#"} scroll={false} aria-label="Close" className="absolute inset-0 bg-black/45" />}
      <section className={`absolute flex w-full flex-col overflow-hidden bg-canvas shadow-2xl ${full ? "inset-0 md:inset-3 md:w-auto md:rounded-2xl" : modal ? "inset-0 md:inset-x-[6vw] md:inset-y-[6vh] md:w-auto md:rounded-2xl" : popup ? "inset-0 md:inset-auto md:left-1/2 md:top-1/2 md:max-h-[90dvh] md:w-[min(56rem,92vw)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl" : `inset-y-0 right-0 ${narrow ? "md:w-[min(44rem,94vw)]" : "md:w-[min(64rem,94vw)]"}`}`}>
        <header className="flex items-start justify-between gap-3 border-b border-line bg-white px-4 py-3.5 md:px-6">
          <span className="flex min-w-0 flex-col">
            <span className="font-display text-lg font-extrabold leading-tight">{title}</span>
            {subtitle && <span className="text-[13px] text-ink-3">{subtitle}</span>}
          </span>
          <span className="flex flex-none items-center gap-1"><HelpButton className="h-11" />
          {onClose
            ? <button type="button" autoFocus aria-label="Close" onClick={onClose} className={closeCls}><X size={20} aria-hidden /></button>
            : <Link href={closeHref ?? "#"} scroll={false} aria-label="Close" className={closeCls}><X size={20} aria-hidden /></Link>}</span>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 md:p-6">{children}</div>
        {footer && <footer className="flex flex-wrap items-center gap-2 border-t border-line bg-white px-4 py-3 md:px-6">{footer}</footer>}
      </section>
    </div>
  );
}

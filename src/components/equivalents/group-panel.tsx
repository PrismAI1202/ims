"use client";

import { useRef, useState } from "react";
import { Dialog as D } from "radix-ui";
import { X } from "lucide-react";
import { ActionButton, actionButton, Spinner, type ActionLevel } from "@/components/action-button";
import { cn } from "@/components/ui/cn";
import { PortalHome } from "@/components/ui/portal-home";
import type { Panel } from "./use-panel";

/** Everything typed or picked in the panel's forms, as one text: two that differ mean something was changed. */
const typedIn = (box: HTMLElement | null) => JSON.stringify([...(box?.querySelectorAll("form") ?? [])].map((f) => [...new FormData(f)].map(([k, v]) => [k, v instanceof File ? v.name : v])));

/**
 * The panel of the Equivalent groups screen: from the right on a laptop, the whole screen on a phone. Radix keeps the focus in it and
 * closes it on Escape. Closing it any way but by saving asks first when something was typed.
 */
export function GroupPanel({ open, panel, title, children }: { open: boolean; panel: Panel; title: string; children: React.ReactNode }) {
  const from = useRef<HTMLElement | null>(null); // what opened it gets the focus back
  const box = useRef<HTMLDivElement>(null), untouched = useRef(""), [home, setHome] = useState<HTMLElement | null>(null);
  const { asking, setAsking, setTyped, close } = panel;
  const changed = () => typedIn(box.current) !== untouched.current;
  const note = () => { window.setTimeout(() => { if (box.current) setTyped(changed()); }); }; // a picker writes its value a moment after the click

  function wantsOut() {
    if (asking) setAsking(false); // Escape on the question means keep editing
    else if (changed()) setAsking(true);
    else close();
  }

  return (
    <D.Root open={open} onOpenChange={(o) => { if (!o) wantsOut(); }}>
      <D.Portal>
        {/* It is drawn outside <main>, which keeps this screen light, so it says so itself. */}
        <div data-theme="light" ref={setHome} className="text-ink">
          <D.Overlay className="fixed inset-0 z-40 bg-scrim motion-safe:data-[state=open]:animate-[panel-fade_200ms_ease-out]" />
          <D.Content ref={box} aria-describedby={undefined} onInput={note} onClick={note} onKeyUp={note}
            onOpenAutoFocus={(e) => {
              from.current = document.activeElement as HTMLElement | null;
              untouched.current = typedIn(box.current);
              const field = box.current?.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, [role=combobox]");
              if (field) { e.preventDefault(); field.focus(); }
            }}
            onCloseAutoFocus={(e) => { e.preventDefault(); if (from.current?.isConnected) from.current.focus(); }}
            className="fixed inset-0 z-50 flex flex-col bg-surface shadow-md outline-none motion-safe:data-[state=open]:animate-[panel-in_250ms_cubic-bezier(.2,.8,.2,1)] md:left-auto md:w-[min(480px,92vw)]">
            <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4" inert={asking}>
              <D.Title className="min-w-0 text-2xl font-semibold [overflow-wrap:anywhere]">{title}</D.Title>
              <D.Close aria-label="Close" className="flex size-11 flex-none cursor-pointer items-center justify-center rounded-[10px] hover:bg-primary-soft"><X size={20} aria-hidden /></D.Close>
            </header>
            <div inert={asking} className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"><PortalHome value={home}>{children}</PortalHome></div>
            {asking && (
              <div className="absolute inset-0 z-20 flex items-end bg-scrim">
                <div role="alertdialog" aria-label="Discard what you typed?" className="w-full bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                  <p className="text-base font-semibold lg:text-[19px]">Discard what you typed?</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <ActionButton level="main" autoFocus onClick={() => setAsking(false)}>Keep editing</ActionButton>
                    <ActionButton level="risk" onClick={close}>Discard</ActionButton>
                  </div>
                </div>
              </div>
            )}
          </D.Content>
        </div>
      </D.Portal>
    </D.Root>
  );
}

/** Classes for a panel's `<Form>`: its message sits just above the buttons, which stay in view. */
export const panelForm = "group/form flex flex-1 flex-col [&>[role=alert]]:sticky [&>[role=alert]]:bottom-20 [&>[role=alert]]:z-10 [&>[role=alert]]:mx-5 [&>[role=alert]]:mb-3";
export const PanelBody = ({ children }: { children: React.ReactNode }) => <div className="flex flex-1 flex-col gap-6 p-5">{children}</div>;

/** Cancel and the button that saves. While the form is sent (`<Form>` sets aria-busy) the button says what it is doing. */
export function PanelFoot({ level = "main", busy, disabled, children }: { level?: ActionLevel; busy: string; disabled?: boolean; children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 order-last flex items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <D.Close type="button" className={actionButton("text")}>Cancel</D.Close>
      <ActionButton level={level} type="submit" disabled={disabled} className="min-w-0 whitespace-normal">
        <span className="group-aria-busy/form:hidden">{children}</span>
        <span className="hidden items-center gap-2 group-aria-busy/form:inline-flex"><Spinner />{busy}</span>
      </ActionButton>
    </div>
  );
}

/** One large choice of a few. */
export function RadioCard({ name, value, checked, onPick, title, text }: { name: string; value: string; checked: boolean; onPick: () => void; title: string; text: string }) {
  return (
    <label className={cn("flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border px-3.5 py-3 transition-colors duration-150 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus motion-reduce:transition-none",
      checked ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface hover:bg-primary-soft")}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onPick} className="sr-only" />
      <span aria-hidden className={cn("mt-0.5 flex size-5 flex-none items-center justify-center rounded-full border-2", checked ? "border-on-primary" : "border-border-strong")}>{checked && <span className="size-2.5 rounded-full bg-on-primary" />}</span>
      <span className="flex min-w-0 flex-col"><span className="text-[15px] font-semibold">{title}</span><span className={cn("text-sm", !checked && "text-ink-2")}>{text}</span></span>
    </label>
  );
}

export const Tags = ({ values, none, mono = false }: { values: string[]; none: string; mono?: boolean }) => values.length === 0 ? <p className="text-[15px] text-ink-2">{none}</p>
  : <ul className="flex flex-wrap gap-1.5">{values.map((v) => <li key={v} className={cn("rounded-md bg-surface-sunken px-2 py-1 text-sm [overflow-wrap:anywhere]", mono && "font-mono")}>{v}</li>)}</ul>;

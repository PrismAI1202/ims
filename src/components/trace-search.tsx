"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { ScanButton } from "@/components/scan-button";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { codeOf } from "@/lib/scan-parse";
import { traceHref } from "@/lib/trace";

interface Suggestion { type: string; code: string; desc: string }

/**
 * The search of the Traceability screen: type or scan any code (PO, GRN, lot, heat, MR slip, run, box, dispatch) and it lands on its
 * trace. Matching codes are offered while typing. `bar` is the same search in the top bar of every page.
 */
export function TraceSearch({ initial = "", variant = "page", label, scanTitle, scanHint, scanLabel, suggest = true }: {
  initial?: string; variant?: "page" | "bar"; label: string; scanTitle: string; scanHint: string; scanLabel: string; suggest?: boolean;
}) {
  const router = useRouter();
  const listId = useId();
  const box = useRef<HTMLFormElement>(null);
  const [text, setText] = useState(initial);
  const [found, setFound] = useState<{ q: string; rows: Suggestion[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const [pending, start] = useTransition();
  const q = text.trim(), ready = open && q.length >= 2 && found?.q === q;

  useEffect(() => {
    if (!open || !suggest || q.length < 2) return;
    const stop = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/trace-search?q=${encodeURIComponent(q)}`, { signal: stop.signal });
        if (res.ok) { setFound({ q, rows: await res.json() }); setAt(-1); }
      } catch { /* typing went on, or the network is down: the search itself still works */ }
    }, 180);
    return () => { clearTimeout(t); stop.abort(); };
  }, [q, open, suggest]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function go(raw: string) {
    const code = codeOf(raw);
    if (!code) return;
    setText(code); setOpen(false);
    start(() => router.push(traceHref(code)));
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") return setOpen(false);
    if (!ready || !found.rows.length || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    const k = found.rows.length, step = e.key === "ArrowDown" ? 1 : -1;
    setAt((i) => (i < 0 ? (step > 0 ? 0 : k - 1) : (i + step + k) % k));
  }

  const input = {
    name: "q", value: text, "aria-label": label, autoComplete: "off", spellCheck: false, role: "combobox", "aria-expanded": ready, "aria-controls": listId, "aria-autocomplete": "list" as const,
    "aria-activedescendant": ready && at >= 0 ? `${listId}-${at}` : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setText(e.target.value); setOpen(true); }, onFocus: () => { if (q !== initial) setOpen(true); }, onKeyDown: onKey,
  };
  const bar = variant === "bar";
  return (
    <form ref={box} role="search" aria-busy={pending} onSubmit={(e) => { e.preventDefault(); go(ready && at >= 0 ? found.rows[at].code : text); }}
      className={cn("relative print:hidden", bar ? "hidden w-full max-w-sm flex-1 items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-3 focus-within:outline-2 focus-within:outline-focus md:flex" : "flex max-w-3xl flex-wrap items-center gap-2.5")}>
      {bar ? (
        <>
          <Search size={18} aria-hidden className="flex-none text-ink-3" />
          <input {...input} placeholder={label} className="h-10 w-full min-w-0 bg-transparent text-[15px] placeholder:text-ink-3 outline-none!" />
          <ScanButton onScan={go} title={scanTitle} hint={scanHint} label={scanLabel} variant="fab"
            className="flex size-9 flex-none items-center justify-center rounded-md border border-border-strong bg-surface text-ink-2 hover:bg-surface-sunken" />
        </>
      ) : (
        <>
          <label className="flex min-h-12 min-w-0 flex-[1_1_260px] items-center gap-2.5 rounded-[10px] border border-border-strong bg-surface px-3.5 focus-within:outline-2 focus-within:outline-focus">
            <Search size={18} aria-hidden className="flex-none text-ink-3" />
            <input {...input} autoFocus={!initial} placeholder="PO, GRN, heat lot, MR slip, run, box, FG lot, invoice" className="h-11 w-full min-w-0 bg-transparent font-mono text-base placeholder:font-sans placeholder:text-ink-3 outline-none!" />
          </label>
          <ScanButton onScan={go} title={scanTitle} hint={scanHint} label={scanLabel} variant="fab"
            className="flex size-12 flex-none items-center justify-center rounded-[10px] border border-border-strong bg-surface text-ink hover:bg-surface-sunken" />
          <Button type="submit" loading={pending} loadingLabel="Tracing" className="h-12 md:h-12 md:px-6">Trace</Button>
        </>
      )}
      <div id={listId} role="listbox" aria-label="Matching codes" hidden={!ready}
        className={cn("absolute left-0 top-full z-40 mt-1.5 max-h-[60vh] overflow-y-auto rounded-[10px] border border-border-strong bg-surface p-1.5 shadow-md", bar ? "right-0 left-auto w-[min(34rem,calc(100vw-1.5rem))]" : "w-full max-w-2xl")}>
        {ready && found.rows.map((r, i) => (
          <button key={`${r.type}|${r.code}`} id={`${listId}-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} onClick={() => go(r.code)} onPointerMove={() => setAt(i)}
            className={cn("flex min-h-11 w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-left", i === at && "bg-primary-soft")}>
            <span className="w-24 flex-none text-xs font-semibold text-primary-ink">{r.type}</span>
            <span className="flex-none font-mono text-sm font-semibold">{r.code}</span>
            <span className="min-w-0 truncate text-[13px] text-ink-3">{r.desc}</span>
          </button>
        ))}
        {ready && found.rows.length === 0 && <p className="p-2.5 text-sm text-ink-3">No code matches yet. Keep typing, or press Enter to search.</p>}
      </div>
    </form>
  );
}

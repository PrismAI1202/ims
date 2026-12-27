"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { ScanButton } from "@/components/scan-button";
import { Spinner, TraceButton, traceButton } from "@/components/trace/trace-button";
import { say, TraceMessage } from "@/components/trace/trace-message";
import { cn } from "@/components/ui/cn";
import { codeOf } from "@/lib/scan-parse";
import { SEARCH_FOR, traceHref, type SearchFor } from "@/lib/trace";

interface Row { type: string; code: string; desc?: string }
/** What the list under the box shows: the user's own recent searches, or codes matching what is typed. */
type Showing = "recent" | "codes" | null;

const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/** Keeps a search in the user's own list. It never holds the search up, and a failure is nobody's problem. */
export function rememberSearch(code: string) {
  void fetch("/api/v1/trace-recents", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) }).catch(() => {});
}

/**
 * The search of the Traceability screen: type or scan any code (PO, GRN, lot, heat, MR slip, run, box, dispatch) and it lands on its
 * trace. A click in the box offers the user's recent searches, typing offers matching codes. `bar` is the same search in the top bar of
 * the other pages. `large` is the start page's, with its Trace button; `only` is the start card in use.
 */
export function TraceSearch({ initial = "", variant = "page", large = false, label, hint = "Type or scan any code", scanTitle, scanHint, scanLabel, suggest = true, only, onAll, inputRef }: {
  initial?: string; variant?: "page" | "bar"; large?: boolean; label: string; hint?: string; scanTitle: string; scanHint: string; scanLabel: string; suggest?: boolean;
  only?: SearchFor; onAll?: () => void; inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const router = useRouter();
  const listId = useId();
  const box = useRef<HTMLFormElement>(null), own = useRef<HTMLInputElement>(null), input = inputRef ?? own;
  const [text, setText] = useState(initial);
  const [found, setFound] = useState<{ key: string; rows: Row[] | null } | null>(null); // rows null: they couldn't be loaded
  const [recent, setRecent] = useState<{ rows: Row[]; failed: boolean } | null>(null);
  const [showing, setShowing] = useState<Showing>(null);
  const [at, setAt] = useState(-1);
  const [pending, start] = useTransition();
  const q = text.trim(), key = `${only ?? ""}|${q}`, bar = variant === "bar";

  useEffect(() => {
    if (showing !== "codes" || !suggest || q.length < 2) return;
    const stop = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/trace-search?${new URLSearchParams({ q, ...(only ? { for: only } : {}) })}`, { signal: stop.signal });
        const rows = res.ok ? ((await res.json()) as Row[]) : null;
        setFound({ key, rows }); setAt(-1);
      } catch { if (!stop.signal.aborted) { setFound({ key, rows: null }); setAt(-1); } }
    }, 180);
    return () => { clearTimeout(t); stop.abort(); };
  }, [q, key, only, showing, suggest]);

  // Asked for each time the list opens, so a search made on the phone is there on the laptop.
  useEffect(() => {
    if (showing !== "recent" || !suggest) return;
    const stop = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/v1/trace-recents", { signal: stop.signal });
        if (!res.ok) throw new Error();
        setRecent({ rows: await res.json(), failed: false });
      } catch { if (!stop.signal.aborted) setRecent((r) => ({ rows: r?.rows ?? [], failed: true })); }
    })();
    return () => stop.abort();
  }, [showing, suggest]);

  useEffect(() => {
    if (!showing) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setShowing(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [showing]);

  // Ready to type on the start page, but not on a phone, where the keyboard would jump up.
  useEffect(() => { if (large && window.matchMedia?.("(pointer: fine)").matches) input.current?.focus(); }, [large, input]);

  const kinds: readonly string[] | null = only ? SEARCH_FOR[only] : null;
  const mine = (recent?.rows ?? []).filter((r) => (!kinds || kinds.includes(r.type)) && (q.length !== 1 || r.code.toLowerCase().includes(q.toLowerCase())));
  const ready = suggest && (showing === "recent" ? recent !== null : showing === "codes" && q.length >= 2 && found?.key === key);
  const rows = !ready ? [] : showing === "recent" ? mine : found?.rows ?? [], failed = showing === "recent" ? !!recent?.failed : found?.rows === null;
  const said = !ready ? "" : failed ? "" : rows.length === 0 ? (showing === "recent" ? "No recent searches" : "No matches") : showing === "recent" ? plural(rows.length, "recent search", "recent searches") : plural(rows.length, "match", "matches");

  function open(to: Showing) { setShowing(to); setAt(-1); }
  function go(raw: string) {
    const code = codeOf(raw);
    if (!code) { say("Type or scan a code first"); input.current?.focus(); return; }
    setText(code); open(null);
    if (suggest) rememberSearch(code);
    start(() => router.push(traceHref(code)));
  }
  async function clear() {
    setRecent({ rows: [], failed: false }); setAt(-1); input.current?.focus();
    try {
      const res = await fetch("/api/v1/trace-recents", { method: "DELETE" });
      if (!res.ok) throw new Error();
      say("Recent searches cleared");
    } catch { setRecent({ rows: [], failed: true }); }
  }
  function onClick() {
    if (showing) return;
    if (q && q === initial) input.current?.select();
    open(q.length < 2 || q === initial ? "recent" : "codes");
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") return open(null);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (!showing) { if (e.key === "ArrowDown") { e.preventDefault(); open("recent"); } return; }
    if (!rows.length) return;
    e.preventDefault();
    const k = rows.length, step = e.key === "ArrowDown" ? 1 : -1;
    setAt((i) => (i < 0 ? (step > 0 ? 0 : k - 1) : (i + step + k) % k));
  }

  const field = {
    ref: input, name: "q", value: text, "aria-label": label, autoComplete: "off", autoCorrect: "off", autoCapitalize: "off", spellCheck: false, enterKeyHint: "go" as const, role: "combobox", "aria-expanded": rows.length > 0,
    "aria-controls": rows.length > 0 ? listId : undefined, "aria-autocomplete": "list" as const, "aria-activedescendant": at >= 0 && rows[at] ? `${listId}-${at}` : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setText(e.target.value); open(e.target.value.trim().length < 2 ? "recent" : "codes"); }, onClick, onKeyDown: onKey,
  };
  const icon = pending ? <span className="flex-none text-primary-ink"><Spinner /></span> : <Search size={18} aria-hidden className="flex-none text-ink-3" />;
  const note = "px-2.5 py-2 text-sm text-ink-2";
  return (
    <form ref={box} role="search" aria-label={bar ? label : "Trace a code"} aria-busy={pending} onSubmit={(e) => { e.preventDefault(); go(rows[at]?.code ?? text); }}
      className={cn("relative print:hidden", bar ? "hidden w-full max-w-sm flex-1 items-center gap-2 rounded-[10px] border border-border-strong bg-surface px-3 focus-within:outline-2 focus-within:outline-focus md:flex"
        : cn("flex items-center gap-2 rounded-[10px] border border-border-strong bg-surface pl-3.5 pr-1 focus-within:outline-2 focus-within:outline-focus", large ? "min-h-14 w-full" : "min-h-12 w-full max-w-2xl"))}>
      {icon}
      <input {...field} placeholder={bar ? label : hint}
        className={cn("w-full min-w-0 bg-transparent placeholder:text-ink-3 outline-none!", bar ? "h-10 text-[15px]" : "h-11 text-base not-placeholder-shown:font-mono")} />
      <ScanButton onScan={go} title={scanTitle} hint={scanHint} label={scanLabel} variant="fab"
        className={bar ? "flex size-9 flex-none items-center justify-center rounded-md border border-border-strong bg-surface text-ink-2 hover:bg-surface-sunken"
          : "flex size-11 flex-none items-center justify-center rounded-md text-ink-2 hover:bg-surface-sunken"} />
      {large ? <TraceButton level="main" type="submit" busy={pending} busyLabel="Tracing…" className="min-h-11 rounded-md">Trace</TraceButton> : <button type="submit" tabIndex={-1} className="sr-only">Trace</button>}
      <span aria-live="polite" className="sr-only">{said}</span>
      <TraceMessage />
      {ready && (
        <div className={cn("absolute top-full z-40 mt-1.5 flex max-h-[min(45dvh,26rem)] flex-col overflow-y-auto rounded-[10px] border border-border-strong bg-surface p-1.5 shadow-md md:max-h-[60dvh]", bar ? "right-0 w-[min(34rem,calc(100vw-1.5rem))]" : "inset-x-0")}>
          {showing === "recent" && !failed && <p className="px-2.5 pb-1 pt-1.5 text-sm font-semibold text-ink-2">Recent searches</p>}
          {rows.length > 0 && (
            <div id={listId} role="listbox" aria-label={showing === "recent" ? "Recent searches" : "Matching codes"}>
              {rows.map((r, i) => (
                <button key={`${r.type}|${r.code}`} id={`${listId}-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} onClick={() => go(r.code)} onPointerMove={() => setAt(i)}
                  className={cn("flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-left text-sm", i === at && "bg-primary-soft")}>
                  <span className="w-24 flex-none font-semibold text-primary-ink">{r.type}</span>
                  <span className="min-w-0 font-mono font-semibold [overflow-wrap:anywhere]">{r.code}</span>
                  {r.desc && <span className="hidden min-w-0 flex-1 truncate text-ink-3 sm:block">{r.desc}</span>}
                </button>
              ))}
            </div>
          )}
          {failed ? <p className={note}>{showing === "recent" ? "Recent searches aren't available right now." : "Suggestions aren't available right now. Press Enter to search."}</p>
            : rows.length === 0 && (
              <p className={note}>{showing === "recent" ? (recent?.rows.length ? (only ? "None of your recent searches are of this kind." : "None of your recent searches match.") : "Your recent searches will show here.")
                : only ? "Nothing of this kind matches." : "No code matches yet. Keep typing, or press Enter to search."}</p>
            )}
          {only && onAll && rows.length === 0 && !failed && (showing === "codes" || !!recent?.rows.length) && <button type="button" onClick={onAll} className={traceButton("text", "self-start")}>Search all codes</button>}
          {showing === "recent" && rows.length > 0 && <button type="button" onClick={clear} className={traceButton("text", "self-start")}>Clear recent searches</button>}
        </div>
      )}
    </form>
  );
}

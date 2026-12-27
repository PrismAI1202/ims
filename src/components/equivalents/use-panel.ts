"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

interface Open { panel: string | null; grade: string | null }
const openIn = (p: URLSearchParams): Open => ({ panel: p.get("panel"), grade: p.get("grade") });

/**
 * Which panel is open, kept in the address (`?panel=add`), so Back closes it and a reload keeps it. Everything a panel shows is on the page
 * already, so it opens at once, without asking the server. With something typed (`setTyped`), Back asks first (`asking`): the router has
 * left the address by the time anybody hears of it, so the panel is held open and its address put back.
 */
export function usePanel() {
  const path = usePathname(), params = useSearchParams(), address = params.toString(), pushed = useRef(false);
  const [typed, setTyped] = useState(false), [asking, setAsking] = useState(false);
  // The router takes the new address a moment after the click: until then the click itself says what is open.
  const [clicked, setClicked] = useState<Open | null>(null), [seen, setSeen] = useState(address);
  if (seen !== address) {
    const was = new URLSearchParams(seen), left = was.has("panel") && !params.has("panel");
    const hold = left && typed && !params.has("ok") && was.get("id") === params.get("id"); // `ok`: it was saved
    setSeen(address); setClicked(hold ? openIn(was) : null);
    if (hold) setAsking(true); else if (left) { setTyped(false); setAsking(false); }
  }
  const now = (seen === address && clicked) || openIn(params), held = asking && !params.has("panel") ? now : null;

  function push({ panel, grade }: Open) {
    const p = new URLSearchParams(window.location.search);
    p.set("panel", panel!); p.delete("ok"); p.delete("error");
    if (grade) p.set("grade", grade); else p.delete("grade");
    pushed.current = true;
    window.history.pushState(null, "", `${path}?${p}`);
  }
  useEffect(() => {
    if (held?.panel) push(held);
    else if (!params.has("panel")) pushed.current = false; // a save went on without the panel: closing a later one, opened by a link, must not step back past it
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per address
  }, [address]);
  // Back pressed before the router caught up with the opening leaves the address as it was: go by the address itself.
  useEffect(() => {
    let timer = 0;
    const onPop = () => { timer = window.setTimeout(() => setClicked(openIn(new URLSearchParams(window.location.search)))); };
    window.addEventListener("popstate", onPop);
    return () => { window.removeEventListener("popstate", onPop); window.clearTimeout(timer); };
  }, []);

  function open(panel: string, grade?: string) {
    const to = { panel, grade: grade ?? null };
    setTyped(false); setAsking(false); setClicked(to);
    push(to);
  }
  function close() {
    setTyped(false); setAsking(false); setClicked({ panel: null, grade: null });
    if (pushed.current) { pushed.current = false; window.history.back(); return; } // opened here: undo that step
    const p = new URLSearchParams(window.location.search); // opened by a link or a reload: just drop it
    p.delete("panel"); p.delete("grade");
    window.history.replaceState(null, "", p.size ? `${path}?${p}` : path);
  }
  return { ...now, open, close, asking, setAsking, setTyped };
}
export type Panel = ReturnType<typeof usePanel>;

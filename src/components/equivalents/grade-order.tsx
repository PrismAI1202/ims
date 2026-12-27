"use client";

import { useLayoutEffect, useOptimistic, useRef, useState, useTransition } from "react";

import { offline } from "./offline";

type Move = (gradeId: string, dir: "up" | "down") => Promise<{ error: string } | undefined>;

/**
 * The approved grades, best first. A move shows at once, the rows slide to their new places, and the server is told; if it refuses, the
 * rows go back and the reason shows. `row` draws one grade and gets what its arrows need.
 */
export function GradeOrder<T extends { id: string; gradeName: string }>({ grades, move, row }: {
  grades: T[]; move: Move;
  row: (g: T, i: number, go: (dir: "up" | "down") => void) => React.ReactNode;
}) {
  const [shown, swap] = useOptimistic(grades, (now, m: { id: string; dir: "up" | "down" }) => {
    const i = now.findIndex((g) => g.id === m.id), j = m.dir === "up" ? i - 1 : i + 1;
    if (i < 0 || !now[j]) return now;
    const next = [...now]; [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const [, start] = useTransition();
  const [said, setSaid] = useState<{ id: string; error?: string } | null>(null);
  const list = useRef<HTMLOListElement>(null), tops = useRef(new Map<string, number>());

  // Each row starts where it was and slides to where it is. Offsets are inside the list, so scrolling doesn't count as moving.
  useLayoutEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const el of list.current?.querySelectorAll<HTMLElement>("[data-grade]") ?? []) {
      const id = el.dataset.grade!, was = tops.current.get(id), top = el.offsetTop;
      if (!calm && was !== undefined && was !== top) el.animate([{ transform: `translateY(${was - top}px)` }, { transform: "none" }], { duration: 250, easing: "cubic-bezier(.2,.8,.2,1)" });
      tops.current.set(id, top);
    }
  }, [shown]);

  function go(g: T, dir: "up" | "down") {
    const to = shown.findIndex((x) => x.id === g.id) + (dir === "up" ? 0 : 2);
    if (to < 1 || to > shown.length) return;
    setSaid({ id: g.id });
    start(async () => {
      swap({ id: g.id, dir });
      const r = await move(g.id, dir).catch(offline);
      if (r?.error) setSaid({ id: g.id, error: r.error });
    });
  }
  const place = shown.findIndex((g) => g.id === said?.id);
  return (
    <>
      <ol ref={list} className="relative flex flex-col gap-2">{shown.map((g, i) => <li key={g.id} data-grade={g.id}>{row(g, i, (dir) => go(g, dir))}</li>)}</ol>
      <p role="status" className={said ? (said.error ? "text-sm text-danger-ink" : "text-sm text-ink-2") : "sr-only"}>{said?.error ?? (place >= 0 && `${shown[place].gradeName} is now number ${place + 1}`)}</p>
    </>
  );
}

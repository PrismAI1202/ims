"use client";

import { useEffect, useRef } from "react";
import { suggestBooking, type SuggestFeed } from "@/lib/booking-suggestion";

type Mould = { cavities: number; partWeightG: number; runnerWeightG: number };

/**
 * Inside a Book production form that came ready filled: when Good parts or Rejected is changed, Shots and the material quantities follow,
 * so booking part of a job doesn't leave the material of all of it. A box someone typed in themselves is left alone.
 */
export function FollowParts({ feed, ...mould }: Mould & { feed: SuggestFeed[] }) {
  const at = useRef<HTMLSpanElement>(null), given = useRef({ feed, mould });
  useEffect(() => { given.current = { feed, mould }; });
  useEffect(() => {
    const form = at.current?.closest("form");
    if (!form) return;
    const own = new Set<string>(), box = (name: string) => form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    const set = (name: string, value: number) => { const el = box(name); if (el && !own.has(name)) { el.value = String(value); el.removeAttribute("aria-invalid"); } };
    const onInput = (e: Event) => {
      const name = (e.target as HTMLInputElement).name ?? "";
      if (name === "shots" || name.startsWith("lotqty_")) own.add(name);
      if (name !== "goodParts" && name !== "rejectParts") return;
      const { feed, mould } = given.current;
      const sug = suggestBooking({ left: Number(box("goodParts")?.value || 0) + Number(box("rejectParts")?.value || 0), ...mould, feed });
      if (!sug) return;
      set("shots", sug.shots);
      feed.forEach((m, i) => { const lot = sug.lots[m.itemId]; if (lot) set(`lotqty_${i}`, lot.qty); });
    };
    form.addEventListener("input", onInput);
    return () => form.removeEventListener("input", onInput);
  }, []);
  return <span ref={at} hidden />;
}

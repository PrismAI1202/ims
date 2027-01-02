"use client";

import { saved } from "@/lib/toast";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { say } from "@/components/short-message";

/** What a save says (`?ok=`), for four seconds. It leaves the address at once, so a reload doesn't say it again. */
export function SavedMessage() {
  const path = usePathname(), ok = useSearchParams().get("ok");
  useEffect(() => {
    if (!ok) return;
    say(ok, 4000);
    saved();
    const p = new URLSearchParams(window.location.search);
    p.delete("ok");
    window.history.replaceState(null, "", p.size ? `${path}?${p}` : path);
  }, [ok, path]);
  return null;
}

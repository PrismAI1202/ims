"use client";
import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 767.98px)";
const subscribe = (cb: () => void) => {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** True below 768px. False on the server, so server HTML is the laptop variant and the phone variant swaps in after hydration. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}

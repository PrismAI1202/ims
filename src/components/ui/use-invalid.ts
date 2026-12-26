"use client";
import { useEffect, useState, type RefObject } from "react";

/** <Form> marks fields with aria-invalid; custom pickers mirror their hidden input's mark onto the visible trigger. */
export function useInvalid(ref: RefObject<HTMLInputElement | null>): boolean {
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBad(el.getAttribute("aria-invalid") === "true");
    read();
    const obs = new MutationObserver(read);
    obs.observe(el, { attributes: true, attributeFilter: ["aria-invalid"] });
    return () => obs.disconnect();
  }, [ref]);
  return bad;
}

"use client";

import { useEffect, useRef } from "react";
import Link, { useLinkStatus } from "next/link";
import { useSearchParams } from "next/navigation";
import { Spinner } from "@/components/action-button";

// The report opened from here, so focus can go to it and come back to its link. Null when the page was opened straight on a report.
let opened: string | null = null;

function Opening() {
  const { pending } = useLinkStatus();
  return pending ? <span className="ml-2 inline-flex items-center align-middle"><Spinner /><span role="status" className="sr-only">Opening report</span></span> : null;
}

/** A link to QA's report, which opens inside its stage. */
export function ReportLink({ id, href, className, children }: { id: string; href: string; className?: string; children: React.ReactNode }) {
  const link = useRef<HTMLAnchorElement>(null), open = useSearchParams().get("qa");
  useEffect(() => { if (!open && opened === id) { opened = null; link.current?.focus({ preventScroll: true }); } }, [open, id]);
  return <Link ref={link} href={href} scroll={false} onClick={() => { opened = id; }} className={className}>{children}<Opening /></Link>;
}

/** Around an open report: after a click, focus goes to its heading. */
export function ReportFocus({ id, children }: { id: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = opened === id ? box.current?.querySelector<HTMLElement>("h2") : null;
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  }, [id]);
  return <div ref={box}>{children}</div>;
}

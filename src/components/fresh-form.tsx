"use client";

import { Fragment } from "react";
import { useRouter } from "next/navigation";

/**
 * An editor that starts from what is saved each time it is opened. Next keeps a page you leave in memory and shows it again as it was, so
 * without this an editor comes back with old ticks and text, and saving it would undo what was changed since. The browser's Back still
 * brings back what was being typed, unless the record itself was changed: that is what `version` is for.
 */
export function FreshForm({ version = "", children }: { version?: string; children: React.ReactNode }) {
  const { bfcacheId } = useRouter();
  return <Fragment key={`${bfcacheId}|${version}`}>{children}</Fragment>;
}

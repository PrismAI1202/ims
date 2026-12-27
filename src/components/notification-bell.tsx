"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Popover } from "radix-ui";
import { Bell, ChevronRight } from "lucide-react";
import { cn } from "@/components/ui/cn";

interface Item { id: string; title: string; body: string; url: string; createdAt: string; readAt: string | null }
interface Task { key: string; title: string; href: string; count: number }
interface Data { unread: number; items: Item[]; tasks?: Task[] }

const EVERY_MS = 60_000;
const ago = (iso: string, now: number) => {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  return min < 1 ? "Just now" : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
};
const inside = (url: string) => (/^\/(?!\/)/.test(url) ? url : "/dashboard");

/** The bell: how many messages are new, and on a click the messages from other people's work and what waits for the user now. */
export function NotificationBell({ label }: { label: string }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(0);

  const load = useCallback(async (tasks: boolean) => {
    try {
      const res = await fetch(`/api/v1/notifications${tasks ? "?tasks=1" : ""}`);
      if (!res.ok) throw new Error(String(res.status));
      const got = (await res.json()) as Data;
      setNow(Date.now()); setFailed(false);
      setData((was) => ({ ...got, tasks: got.tasks ?? was?.tasks }));
      return got;
    } catch { setFailed(true); return null; }
  }, []);

  // New ones: on every screen change, and every minute while the tab is in front. Not while it is open, so the list doesn't move.
  useEffect(() => {
    if (open) return;
    const look = () => { if (document.visibilityState === "visible") void load(false); };
    look();
    const t = setInterval(look, EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", look); };
  }, [open, path, load]);

  const onOpen = async (next: boolean) => {
    setOpen(next);
    if (!next) return;
    const got = await load(true);
    if (!got?.unread || !got.items[0]) return;
    // Seen now: the count goes, and the dots stay until the list is opened again.
    await fetch("/api/v1/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ upTo: got.items[0].createdAt }) }).catch(() => null);
    setData((was) => was && { ...was, unread: 0 });
  };
  const unread = data?.unread ?? 0, close = () => setOpen(false);

  return (
    <Popover.Root open={open} onOpenChange={onOpen}>
      <Popover.Trigger aria-label={unread ? `${label}, ${unread} new` : label} className="relative flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-surface-sunken data-[state=open]:bg-surface-sunken">
        <Bell size={20} aria-hidden />
        {unread > 0 && <span aria-hidden className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-danger px-1 text-center font-mono text-[11px] font-bold leading-5 text-white">{unread > 99 ? "99+" : unread}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={8} aria-label={label}
          className="z-50 flex max-h-[min(36rem,calc(100dvh-6rem))] w-[min(25rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-[10px] border border-line bg-surface text-ink shadow-lg outline-none">
          <h2 className="border-b border-line px-4 py-3 font-semibold">{label}</h2>
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            {!data?.tasks && <p className="px-4 py-6 text-sm text-ink-3">{failed ? "Could not load them. Close this and try again." : "Loading…"}</p>}
            {data?.tasks && (
              <>
                {data.items.length > 0 && <Heading>From other people</Heading>}
                <ul>
                  {data.items.map((i) => (
                    <li key={i.id}>
                      <Link href={inside(i.url)} onClick={close} className="flex gap-3 px-4 py-2.5 hover:bg-surface-sunken focus-visible:bg-surface-sunken focus-visible:outline-none">
                        <span className={cn("mt-2 size-2 flex-none rounded-full", i.readAt ? "bg-transparent" : "bg-primary")}>{!i.readAt && <span className="sr-only">New</span>}</span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-3"><b className="font-semibold">{i.title}</b><span className="flex-none text-xs text-ink-3">{ago(i.createdAt, now)}</span></span>
                          <span className="block break-words text-sm text-ink-2">{i.body}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {data.tasks.length > 0 && <Heading>Waiting for you now</Heading>}
                <ul>
                  {data.tasks.map((t) => (
                    <li key={t.key}>
                      <Link href={t.href} onClick={close} className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm hover:bg-surface-sunken focus-visible:bg-surface-sunken focus-visible:outline-none">
                        <span className="min-w-8 flex-none rounded-md bg-primary-soft px-1.5 py-0.5 text-center font-semibold tabular-nums text-primary-ink">{t.count}</span>
                        <span className="min-w-0 flex-1">{t.title}</span><ChevronRight size={16} aria-hidden className="flex-none text-ink-3" />
                      </Link>
                    </li>
                  ))}
                </ul>
                {data.items.length + data.tasks.length === 0 && <p className="px-4 py-8 text-center text-sm text-ink-3">Nothing new. When someone&apos;s work reaches you, it shows here.</p>}
              </>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) => <h3 className="bg-surface-sunken px-4 py-1.5 text-[13px] font-semibold text-ink-3">{children}</h3>;

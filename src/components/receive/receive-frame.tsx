import { cache } from "react";
import { RailFrame } from "@/components/rail-frame";
import type { HomeUser } from "@/components/home/types";
import { RECEIVE_TABS, receiveHref, type ReceiveTab } from "@/lib/receive";
import { workOfReceiving } from "@/server/services/work-counts";

/** Read once per request: the left panel and the open part show the same numbers. */
export const receiveWork = cache((user: HomeUser) => workOfReceiving(user));

/** Receive goods: its parts on the left, also beside an open delivery. */
export async function ReceiveFrame({ user, open, children }: { user: HomeUser; open: ReceiveTab; children: React.ReactNode }) {
  const work = await receiveWork(user), of: Partial<Record<ReceiveTab, number>> = work;
  return (
    <RailFrame name="Receive goods" open={open} items={RECEIVE_TABS.map((t) => ({ key: t.key, label: t.label, title: t.title, href: receiveHref(t.key), note: t.note, badge: of[t.key] ?? 0, urgent: (of[t.key] ?? 0) > 0 }))}>
      {children}
    </RailFrame>
  );
}

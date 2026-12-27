import { unstable_rethrow } from "next/navigation";
import type { FormAction } from "@/lib/action-result";

/** A save that never reached the server answers like a broken rule, so the panel stays open with everything typed. Anything else goes on. */
export function offline(e: unknown): { error: string; fields: string[] } {
  unstable_rethrow(e); // a save that worked moves on by throwing
  if (e instanceof TypeError) return { error: "Couldn't reach the server, so nothing was saved. Check the connection and try again.", fields: [] };
  throw e;
}
/** Wraps a panel's action: once at a time, however fast the button is pressed, and a lost connection answers in the panel. */
export function orOffline(action: FormAction): FormAction {
  let sending = false;
  return async (data) => {
    if (sending) return;
    sending = true;
    try { return await action(data); } catch (e) { return offline(e); } finally { sending = false; }
  };
}

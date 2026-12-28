// Messages that pop up at the bottom right for a few seconds after an action. A server action needs nothing here: `runAction` sends its
// message as `?ok=…` and the Toaster (components/ui/toaster.tsx) shows it. A button that saves without leaving the screen calls `toast`.

export interface ToastItem { id: number; text: string }

const MAX = 4; // the oldest goes when a fifth comes
const EMPTY: ToastItem[] = [];
let items = EMPTY, lastId = 0;
const listeners = new Set<() => void>(), saves = new Set<() => void>();
const set = (next: ToastItem[]) => { items = next; listeners.forEach((l) => l()); };

/** Says what was just done: name the thing ("Planned: 5,000 of PRD-A01 on M-2."). */
export function toast(text: string) {
  if (text.trim()) set([...items, { id: ++lastId, text }].slice(-MAX));
  saved();
}

/** Something was saved: whatever shows counts loads them again. `toast` says it by itself; a screen with another kind of message calls it. */
export const saved = () => saves.forEach((l) => l());
export const subscribeSaves = (l: () => void) => { saves.add(l); return () => { saves.delete(l); }; };

export const dismissToast = (id: number) => set(items.filter((t) => t.id !== id));

export const subscribeToasts = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const currentToasts = () => items;
export const noToasts = () => EMPTY; // on the server

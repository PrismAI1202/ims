export type Tone = "ok" | "warn" | "danger" | "info" | "neutral";

/** Status colours. Plain module (no "use client") so server files can import it. */
export const TONE_CLASS: Record<Tone, string> = {
  ok: "bg-ok-bg text-ok-ink",
  warn: "bg-warn-bg text-warn-ink",
  danger: "bg-danger-bg text-danger-ink",
  info: "bg-info-bg text-info-ink",
  neutral: "bg-surface-sunken text-ink-2",
};

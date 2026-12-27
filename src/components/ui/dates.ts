/** Date helpers on local yyyy-mm-dd strings. Plain module (no "use client") so server pages can format dates too. */
const pad = (n: number) => String(n).padStart(2, "0");
export const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromIso = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };

export const todayIso = () => toIso(new Date());
export const addDays = (iso: string, n: number) => { const d = fromIso(iso); d.setDate(d.getDate() + n); return toIso(d); };
export const formatDate = (iso: string, locale = "en-GB") =>
  fromIso(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });


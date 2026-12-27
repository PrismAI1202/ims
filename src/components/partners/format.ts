// Short ways of writing figures on Customers & suppliers. Plain module: used by server pages and client tables.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
export const dayYear = (iso: string) => `${day(iso)} ${iso.slice(0, 4)}`;
export const num = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
/** ₹1.09 Cr, ₹43.2 L, ₹8,450: enough to compare at a glance. */
export function shortRupees(n: number) {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)} L`;
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

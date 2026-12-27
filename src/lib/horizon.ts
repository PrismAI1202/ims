const DAY = 86_400_000;

/** Days from today to the last day of next month, so "Next month" takes in every delivery of that month: seen on 27 December, 31 January is 35 days away. */
export function nextMonthDays(today: Date): number {
  const [y, m, d] = [today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()];
  return Math.round((Date.UTC(y, m + 2, 0) - Date.UTC(y, m, d)) / DAY);
}

/** The horizons the MRP screen offers by default; a custom number of days sits beside them. */
export const horizonPresets = (today: Date) => [
  { days: 7, key: "week", label: "Next week" },
  { days: nextMonthDays(today), key: "month", label: "Next month" },
  { days: 90, key: "quarter", label: "Next quarter" },
];

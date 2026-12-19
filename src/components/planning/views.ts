/** The spans the board can show. `width` keeps short jobs readable: the board scrolls sideways inside its card. `tick` is hours between marks. */
export const VIEWS = {
  day: { label: "Day", days: 1, width: 1400, tick: 2 },
  "3days": { label: "3 days", days: 3, width: 2400, tick: 6 },
  week: { label: "Week", days: 7, width: 2600, tick: 12 },
  month: { label: "Month", days: 30, width: 3200, tick: 24 },
} as const;
export type PlanView = keyof typeof VIEWS;

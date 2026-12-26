/** The spans the board can show. The board keeps going past them as the planner scrolls, at the same scale. `width` keeps short jobs readable: the board scrolls sideways inside its card (machines down). `height` is the same when machines are across and time runs down. `tick` is hours between marks. */
export const VIEWS = {
  day: { label: "Day", days: 1, width: 1400, height: 1056, tick: 2 },
  "3days": { label: "3 days", days: 3, width: 2400, height: 1440, tick: 6 },
  week: { label: "Week", days: 7, width: 2600, height: 1680, tick: 12 },
  month: { label: "Month", days: 30, width: 3200, height: 2160, tick: 24 },
} as const;
export type PlanView = keyof typeof VIEWS;

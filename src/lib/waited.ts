/** How long something has waited, from minutes: "42 min", "3 h 5 min", "2 d". */
export const waited = (min: number) => (min < 60 ? `${min} min` : min < 24 * 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 1440)} d`);

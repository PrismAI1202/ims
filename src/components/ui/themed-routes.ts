/** Pages that follow the light/dark theme. Every other page inside the app frame is kept light until it is rebuilt
 *  (old screens hard-code bg-white / text-white). A rebuilt screen adds its route here. */
export const THEMED_ROUTES = ["/ui"] as const;

export const isThemedRoute = (pathname: string) =>
  THEMED_ROUTES.some((r) => pathname === r || pathname.startsWith(r + "/"));

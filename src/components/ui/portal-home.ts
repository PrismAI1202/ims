"use client";

import { createContext, useContext } from "react";

/** Where pickers inside a panel draw their lists. The page's own end by default; a panel that keeps itself light gives its own element, so its lists stay light too. */
export const PortalHome = createContext<HTMLElement | null>(null);
export const usePortalHome = () => useContext(PortalHome) ?? undefined;

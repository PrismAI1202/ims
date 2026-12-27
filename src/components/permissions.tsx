"use client";

import { createContext, use } from "react";

const Mine = createContext<readonly string[]>([]);

/** What the signed-in person may do, for hints on the screen only. Every action still checks on the server. */
export const PermissionsProvider = ({ permissions, children }: { permissions: readonly string[]; children: React.ReactNode }) => <Mine value={permissions}>{children}</Mine>;
export const usePermissions = () => use(Mine);

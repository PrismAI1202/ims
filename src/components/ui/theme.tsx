"use client";

import { ThemeProvider as NextThemes, useTheme } from "next-themes";
import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "./cn";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemes attribute="data-theme" defaultTheme="system" enableSystem themes={["light", "dark"]} disableTransitionOnChange>
      {children}
    </NextThemes>
  );
}

const useMounted = () => useSyncExternalStore(() => () => {}, () => true, () => false);

/** System / Light / Dark as a segmented control. */
export function ThemeSwitch({ labels = { system: "System", light: "Light", dark: "Dark" }, className }: {
  labels?: { system: string; light: string; dark: string }; className?: string;
}) {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  const opts = [
    { key: "system", label: labels.system, Icon: Monitor },
    { key: "light", label: labels.light, Icon: Sun },
    { key: "dark", label: labels.dark, Icon: Moon },
  ] as const;
  return (
    <div role="radiogroup" aria-label="Theme" className={cn("flex gap-1 rounded-[10px] bg-surface-sunken p-1", className)}>
      {opts.map(({ key, label, Icon }) => {
        const on = mounted && theme === key;
        return (
          <button key={key} type="button" role="radio" aria-checked={on} onClick={() => setTheme(key)}
            className={cn("flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium text-ink-2",
              on && "bg-surface font-semibold text-ink shadow-sm")}>
            <Icon size={16} aria-hidden />{label}
          </button>
        );
      })}
    </div>
  );
}

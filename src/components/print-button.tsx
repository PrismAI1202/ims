"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Prints the page (or saves it as a PDF). It never shows on the paper itself. On a page with several sheets, `only` names the one to
 * print: it is on <html> as data-print-only while printing, and the other sheets hide themselves by it.
 */
export function PrintButton({ children = "Print", only }: { children?: React.ReactNode; only?: string }) {
  const print = () => {
    const root = document.documentElement;
    if (only) { root.dataset.printOnly = only; window.addEventListener("afterprint", () => { delete root.dataset.printOnly; }, { once: true }); }
    window.print();
  };
  return <Button className="print:hidden" onClick={print}><Printer size={16} aria-hidden />{children}</Button>;
}

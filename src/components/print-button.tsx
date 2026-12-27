"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Prints the page (or saves it as a PDF). It never shows on the paper itself. */
export function PrintButton({ children = "Print" }: { children?: React.ReactNode }) {
  return <Button className="print:hidden" onClick={() => window.print()}><Printer size={16} aria-hidden />{children}</Button>;
}

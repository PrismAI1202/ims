import {
  BarChart3, Boxes, ClipboardList, Factory, FileText, FlaskConical, GitBranch, Home, LayoutGrid, PackageCheck, PackageOpen,
  Route, ScanLine, Settings, Users, Wrench, type LucideIcon,
} from "lucide-react";
import type { ViewKey } from "@/lib/views";

export const ICONS: Partial<Record<ViewKey | "home" | "more", LucideIcon>> = {
  home: Home, more: LayoutGrid,
  process: GitBranch, orders: FileText, metrics: BarChart3, masters: Settings, settings: Users,
  partners: Users, bom: ClipboardList, demand: ClipboardList, mrp: ClipboardList,
  grn: PackageOpen, quality: FlaskConical, stock: Boxes, requests: ClipboardList, scan: ScanLine,
  production: Factory, fg: PackageCheck, planning: ClipboardList, maintenance: Wrench, trace: Route,
};
export const iconFor = (key?: string) => (key && ICONS[key as keyof typeof ICONS]) || LayoutGrid;

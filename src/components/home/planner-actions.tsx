import { Calculator, CalendarDays, CalendarRange, FileCheck2, FilePlus2, ShoppingCart } from "lucide-react";
import { ActionCards, type HomeAction } from "./action-cards";
import type { HomeProps } from "./types";

// The Planner's key actions, in the order the planner works.
const ACTIONS: HomeAction[] = [
  { href: "/demand/po/new", label: "New Customer PO", sub: "Paste or upload the order, review, confirm", view: "demand", icon: FilePlus2 },
  { href: "/mrp", label: "Materials to buy", sub: "Stock vs need: what to order, from whom, by when", view: "mrp", icon: Calculator },
  { href: "/orders/po/new", label: "New Supplier PO", sub: "Raise a PO to a supplier", view: "orders", perm: "po.manage", icon: ShoppingCart },
  { href: "/planning/month", label: "Month Planning", sub: "The next 30 days on every machine", view: "planning", icon: CalendarRange },
  { href: "/planning", label: "Plan", sub: "Which job runs on which machine, and when", view: "planning", icon: CalendarDays },
  { href: "/orders/close", label: "Close order", sub: "Upload the customer's proof of delivery", view: "orders", icon: FileCheck2, soon: true },
];

export const PlannerActions = ({ user }: HomeProps) => <ActionCards user={user} actions={ACTIONS} />;

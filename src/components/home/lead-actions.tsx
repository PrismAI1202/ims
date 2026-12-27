import { Boxes, Combine, Factory, OctagonPause, PackageCheck, Wrench } from "lucide-react";
import { ActionCards, type HomeAction } from "./action-cards";
import type { HomeProps } from "./types";

// The production lead's key actions, in the order a job runs: get material, book, log stops, finish assembly, pack, look after the mould.
const ACTIONS: HomeAction[] = [
  { href: "/requests", label: "Ask for material", sub: "From the store, for the planned jobs", view: "requests", perm: "request.create", icon: Boxes },
  { href: "/production?open=book", label: "Book production", sub: "Shots, good and rejected parts", view: "production", icon: Factory },
  { href: "/production?open=stop", label: "Log a stop", sub: "Which machine stopped, why and for how long", view: "production", perm: "downtime.log", icon: OctagonPause },
  { href: "/production?view=assembly", label: "Assembly finished", sub: "Hand assembled parts to QA", view: "production", icon: Combine },
  { href: "/fg?tab=pack", label: "Pack and label", sub: "Good parts into customer boxes", view: "fg", perm: "fg.pack", icon: PackageCheck },
  { href: "/maintenance", label: "Moulds and repairs", sub: "Record a service or a repair", view: "maintenance", perm: "maintenance.manage", icon: Wrench },
];

export const LeadActions = ({ user }: HomeProps) => <ActionCards user={user} actions={ACTIONS} />;

import { Boxes, ClipboardCheck, Factory, OctagonPause, PackageCheck, Wrench } from "lucide-react";
import { ActionCards, type HomeAction } from "./action-cards";
import type { HomeProps } from "./types";

// The production lead's key actions, in the order a job runs: get material, check the first parts, book, log stops, pack, look after the mould.
const ACTIONS: HomeAction[] = [
  { href: "/requests", label: "Ask for material", sub: "From the store, for the planned jobs", view: "requests", perm: "request.create", icon: Boxes },
  { href: "/quality?tab=firstoff", label: "First-off check", sub: "Ask QA to approve the first parts", view: "quality", perm: "firstoff.request", icon: ClipboardCheck },
  { href: "/production?open=book", label: "Book production", sub: "Shots, good and rejected parts", view: "production", icon: Factory },
  { href: "/production?open=stop", label: "Log a stop", sub: "Which machine stopped, why and for how long", view: "production", perm: "downtime.log", icon: OctagonPause },
  { href: "/fg?tab=pack", label: "Pack and label", sub: "Good parts into customer boxes", view: "fg", perm: "fg.pack", icon: PackageCheck },
  { href: "/maintenance", label: "Moulds and repairs", sub: "Record a service or a repair", view: "maintenance", perm: "maintenance.manage", icon: Wrench },
];

export const LeadActions = ({ user }: HomeProps) => <ActionCards user={user} actions={ACTIONS} />;

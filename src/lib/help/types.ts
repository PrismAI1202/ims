import type { Permission } from "@/server/auth/permissions";

/** A name as it is written on the screen, what it means or does, and who has it (left out: everyone who opens the screen; several: any of them). */
export type Entry = [name: string, what: string, need?: Permission | Permission[]];

/** What the Help panel says about one screen, or one part of a screen. */
export interface Help {
  title: string;
  /** What the screen is for, in a sentence or two. */ about: string;
  /** What to do here, in order. */ steps?: (string | [step: string, need: Permission | Permission[]])[];
  /** The buttons and links worth explaining. */ buttons?: Entry[];
  /** Explained by the small i only, and not listed in the panel: figures that depend on the role, fields of a form. */ tips?: Entry[];
  /** Columns, figures and statuses. The small i next to a heading or figure looks its name up here first. */ words?: Entry[];
}

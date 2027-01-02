import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ExplainBeside } from "@/components/info-tip";
import { cn } from "@/components/ui/cn";

// The frame of the full-screen set-up pages (an item, a QC preset, a BOM, a master BOM, an equivalent group): a way back, what is open,
// numbered cards one under the other, and one bar at the bottom that says what is missing or ready and saves. No hooks, so a server page
// and a client form can both draw it.

export function SetupHead({ back, backLabel, title, tag, sub, right }: { back: string; backLabel: string; title: React.ReactNode; tag?: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Link href={back} aria-label={backLabel} title={backLabel} className="flex size-12 flex-none items-center justify-center rounded-[10px] border border-border-strong bg-surface text-ink hover:bg-surface-sunken md:size-11"><ArrowLeft size={20} aria-hidden /></Link>
      <div className="min-w-0 flex-[1_1_16rem]">
        <h1 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[22px] font-semibold leading-tight [overflow-wrap:anywhere] lg:text-[28px]">{title}{tag}</h1>
        {sub && <div className="text-[15px] text-ink-2">{sub}</div>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </header>
  );
}

/** One numbered card. `id` lets the index beside it, or a message, jump here. */
export function SetupCard({ n, id, title, note, beside, right, children, className }: { n?: number; id?: string; title: string; /** Under the title. */ note?: React.ReactNode; /** On the title's own line, for a card that is one short choice. */ beside?: React.ReactNode; right?: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return (
    <section id={id} aria-label={title} className={cn("scroll-mt-28 rounded-[10px] border border-line bg-surface p-4 md:p-6", className)}>
      <div className={cn("flex flex-wrap gap-x-4 gap-y-2", beside ? "items-center gap-x-6" : "items-start justify-between", children && "mb-4")}>
        <div className="flex min-w-0 items-start gap-3">
          {n && <span aria-hidden className="flex size-8 flex-none items-center justify-center rounded-full bg-primary text-[15px] font-semibold text-on-primary">{n}</span>}
          <div className="min-w-0"><ExplainBeside word={title}><h2 className="flex min-h-8 items-center text-lg font-semibold lg:text-[19px]">{title}</h2></ExplainBeside>{note && <p className="text-[15px] text-ink-2">{note}</p>}</div>
        </div>
        {beside}{right}
      </div>
      {children}
    </section>
  );
}

/** What is missing (red when it is wrong) or what Save will do, and the buttons. Stays in view while the page scrolls. */
export function SetupFoot({ problem, told, children }: { problem?: string | null; told?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-[10px] border border-line bg-surface px-4 py-3.5 shadow-sm max-md:static md:px-6">
      <p aria-live="polite" className={cn("min-w-0 flex-[1_1_18rem] text-[15px] font-semibold max-md:empty:hidden", problem ? "text-danger-ink" : "text-ok-ink")}>{problem ?? told}</p>
      <div className="flex flex-wrap gap-2 max-md:w-full max-md:[&>*]:flex-1">{children}</div>
    </div>
  );
}

/** Coloured by the check it belongs to, so the same stage reads the same on every screen. */
const STAGE_TONE: Record<string, string> = { IQC: "bg-warn-bg text-warn-ink", FIRST_QC: "bg-primary-soft text-primary-ink", FINAL_QC: "bg-info-bg text-info-ink", PDI: "bg-ok-bg text-ok-ink" };
const STAGE_NAME: Record<string, string> = { IQC: "IQC", FIRST_QC: "First QC", FINAL_QC: "Final QC", PDI: "PDI" };
export const StageTag = ({ stage }: { stage: string }) => <span className={cn("flex-none whitespace-nowrap rounded-md px-2 py-0.5 text-[13px] font-semibold", STAGE_TONE[stage])}>{STAGE_NAME[stage]}</span>;

/** The preset an item follows at one check; red when it has none. */
export function PresetPill({ stage, name, href, short = false }: { stage: string; name: string | null | undefined; href?: string; /** Without the check's own tag, in a list that says it already. */ short?: boolean }) {
  const body = <>{!short && <StageTag stage={stage} />}<span className={cn("min-w-0 truncate text-sm font-medium", name ? "text-ink" : "text-danger-ink")}>{name ?? "Not set"}</span></>;
  const cls = "inline-flex min-w-0 max-w-full items-center gap-2";
  return href ? <Link href={href} className={cn(cls, "min-h-9 rounded-lg px-1 hover:underline")} title={name ?? undefined}>{body}</Link> : <span className={cls} title={name ?? undefined}>{body}</span>;
}

export const fieldLabel = "flex flex-col gap-1.5 text-[15px] font-medium";
/** A dashed "add" button. */
export const addCls = "flex min-h-12 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border-2 border-dashed border-border-strong px-4 text-[15px] font-semibold text-ink-2 hover:border-primary hover:text-primary-ink";
/** A choice drawn as a card, or a chip: blue when chosen. */
export const choiceCls = (on: boolean, extra?: string) => cn("cursor-pointer rounded-[10px] border text-left transition-colors motion-reduce:transition-none", on ? "border-primary bg-primary text-on-primary" : "border-border-strong bg-surface text-ink hover:bg-surface-sunken", extra);

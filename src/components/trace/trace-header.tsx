import { cn } from "@/components/ui/cn";
import { TONE_CLASS } from "@/components/ui/tones";
import { CopyCode } from "./copy-code";

/** The answer first: the code, how it stands, and what can be done with it. The same on a trace, a recall and an item. */
export function TraceHeader({ code, status, bad = false, line, alert, actions }: { code: string; status: string; bad?: boolean; line: string; alert?: string | null; actions?: React.ReactNode }) {
  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-col gap-x-6 gap-y-3 md:flex-row md:flex-wrap md:items-start md:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-start gap-1">
            <h1 className="font-mono text-[25px] font-semibold leading-tight [overflow-wrap:anywhere] lg:text-[34px]">{code}</h1>
            <CopyCode code={code} />
          </div>
          <p className="text-[15px] text-ink-2"><b className={cn("font-semibold", bad ? "text-danger-ink" : "text-ink")}>{status}</b> · {line}</p>
        </div>
        {actions && <div className="flex flex-wrap gap-2 *:flex-1 md:*:flex-none print:hidden">{actions}</div>}
      </div>
      {alert && <p className={cn("rounded-[10px] px-3.5 py-3 text-[15px]", TONE_CLASS.danger)}>{alert}</p>}
    </header>
  );
}

"use client";

import { useRef, useState } from "react";
import { FileText, X } from "lucide-react";
import { fileSize, UPLOAD_ACCEPT, UPLOAD_HINT, uploadProblem } from "@/lib/uploads";
import { cn } from "@/components/ui/cn";
import { inputCls } from "@/components/flash";

/**
 * A certificate upload: says what may be uploaded, shows the file picked with a Remove button, and refuses a file that is too big or of
 * the wrong type the moment it is picked, so it is never sent (and the page can't fail on it).
 */
export function FileField({ name, label }: { name: string; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const clear = () => { if (input.current) input.current.value = ""; setFile(null); };
  const hint = `${name}-hint`;

  return (
    <div className="space-y-1">
      <input ref={input} name={name} type="file" accept={UPLOAD_ACCEPT} aria-label={label} aria-describedby={hint} aria-invalid={problem ? true : undefined}
        className={cn(inputCls, "py-2.5 text-xs", file && "sr-only")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return clear();
          const why = uploadProblem(f);
          setProblem(why);
          if (why) clear(); else setFile({ name: f.name, size: f.size });
        }} />
      {file && (
        <div className="mt-1 flex min-h-11 items-center gap-2 rounded-[10px] border border-line bg-surface px-3 text-sm">
          <FileText size={16} className="flex-none text-ink-3" aria-hidden />
          <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
          <span className="flex-none text-xs text-ink-3">{fileSize(file.size)}</span>
          <button type="button" onClick={() => { clear(); input.current?.focus(); }} aria-label={`Remove ${file.name}`}
            className="-mr-1.5 flex min-h-9 flex-none cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-semibold text-danger-ink hover:bg-danger-bg">
            <X size={14} aria-hidden /> Remove
          </button>
        </div>
      )}
      <p id={hint} role={problem ? "alert" : undefined} className={cn("text-xs", problem ? "font-semibold text-danger-ink" : "text-ink-3")}>{problem ?? UPLOAD_HINT}</p>
    </div>
  );
}

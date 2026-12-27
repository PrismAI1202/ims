"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Camera, CheckCircle2, X, XCircle } from "lucide-react";
import { ScanButton } from "@/components/scan-button";
import { cn } from "./cn";
import { inputClass } from "./input-class";

export function ScanInput({ name, label, defaultValue = "", placeholder, findLabel, scanTitle, scanHint, orTypeLabel, result }: {
  name: string; label: string; defaultValue?: string; placeholder: string; findLabel: string; scanTitle: string; scanHint: string; orTypeLabel: string;
  result?: { tone: "ok" | "danger"; title: string; detail: string };
}) {
  const [v, setV] = useState(defaultValue);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ScanButton onScan={(code) => {
        // The camera calls this outside a React event: commit the value before submitting, or the old value is sent.
        flushSync(() => setV(code));
        input.current?.form?.requestSubmit();
      }} title={scanTitle} hint={scanHint} label={scanTitle} variant="fab"
        className="flex min-h-22 w-full items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-primary-soft text-lg font-semibold text-ink" />
      <div className="flex items-center gap-3 text-sm text-ink-3 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{orTypeLabel}</div>
      <label className="flex flex-col gap-1.5">
        <span className="sr-only">{label}</span>
        <span className="flex">
          <input ref={input} name={name} value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={label}
            autoCapitalize="characters" autoComplete="off" className={cn(inputClass, "rounded-r-none font-mono")} />
          <button type="submit" className="rounded-r-[10px] bg-primary px-4 font-semibold text-on-primary">{findLabel}</button>
        </span>
      </label>
      {result && (
        <div role={result.tone === "danger" ? "alert" : "status"} className={cn("flex gap-3 rounded-[10px] px-4 py-3", result.tone === "ok" ? "bg-ok-bg text-ok-ink" : "bg-danger-bg text-danger-ink")}>
          {result.tone === "ok" ? <CheckCircle2 size={20} aria-hidden /> : <XCircle size={20} aria-hidden />}
          <span><b className="block">{result.title}</b>{result.detail}</span>
        </div>
      )}
    </div>
  );
}

/** Shrinks a photo so its long side is at most `max` px, as JPEG. */
async function shrink(file: File, max = 1600): Promise<File> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/jpeg", 0.82));
  return new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" });
}

export function PhotoUpload({ name, label, hint, takeLabel, removeLabel, max = 6 }: { name: string; label: string; hint?: string; takeLabel: string; removeLabel: string; max?: number }) {
  const [files, setFiles] = useState<File[]>([]);
  const field = useRef<HTMLInputElement>(null);
  const sync = (next: File[]) => {
    setFiles(next);
    const dt = new DataTransfer(); next.forEach((f) => dt.items.add(f));
    if (field.current) field.current.files = dt.files;
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink-2">{label}</span>
      <input ref={field} type="file" name={name} multiple hidden readOnly />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
        {files.map((f, i) => (
          <div key={i} className="relative aspect-square overflow-hidden rounded-[10px] border border-line bg-surface-sunken">
            <img src={URL.createObjectURL(f)} alt="" className="size-full object-cover" />
            <button type="button" aria-label={`${removeLabel} ${i + 1}`} onClick={() => sync(files.filter((_, j) => j !== i))}
              className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full bg-ink text-surface"><X size={16} aria-hidden /></button>
          </div>
        ))}
        {files.length < max && (
          <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] border-2 border-dashed border-primary bg-primary-soft text-sm font-semibold text-primary-ink">
            <Camera size={22} aria-hidden />{takeLabel}
            <input type="file" accept="image/*" capture="environment" multiple className="sr-only"
              onChange={async (e) => { const picked = await Promise.all([...(e.target.files ?? [])].map((f) => shrink(f))); sync([...files, ...picked].slice(0, max)); e.target.value = ""; }} />
          </label>
        )}
      </div>
      {hint && <span className="text-sm text-ink-3">{hint}</span>}
    </div>
  );
}

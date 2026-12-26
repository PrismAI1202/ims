/* Physical labels print black on white on thermal printers; the preview never follows the dark theme. */
export function LabelPreview({ kind, code, name, facts, band, qrSrc }: {
  kind: "lot" | "wip" | "hold" | "box" | "bin"; code: string; name: string; facts: { label: string; value: string }[];
  band?: { text: string; right?: string; outline?: boolean }; qrSrc?: string;
}) {
  if (kind === "bin") return (
    <div data-label data-theme="light" className="flex aspect-[60/30] w-full max-w-[300px] flex-col justify-between rounded border border-[#9aa3b0] bg-[#fff] p-3 text-[#000] shadow-md">
      <div className="font-mono text-[30px] font-bold leading-8">{code}</div>
      {qrSrc && <img src={qrSrc} alt="" className="h-11 w-full object-fill" />}
      <div className="flex justify-between text-[11px]"><span>{name}</span>{facts[0] && <span>{facts[0].value}</span>}</div>
    </div>
  );
  return (
    <div data-label data-theme="light" className="grid aspect-[100/75] w-full max-w-[400px] grid-cols-[1fr_auto] grid-rows-[auto_1fr_auto] gap-x-3 gap-y-1.5 rounded border border-[#9aa3b0] bg-[#fff] p-3.5 text-[#000] shadow-md">
      <div className="min-w-0"><div className="truncate font-mono text-[26px] font-bold leading-7">{code}</div><div className="text-[13px] font-semibold leading-4">{name}</div></div>
      <div className="row-span-2 size-[108px]">{qrSrc ? <img src={qrSrc} alt="" className="size-full" /> : <div className="size-full border-4 border-[#000]" aria-hidden />}</div>
      <dl className="grid grid-cols-[auto_1fr] content-start gap-x-2 gap-y-0.5 text-xs">
        {facts.map((f) => <div key={f.label} className="contents"><dt className="opacity-70">{f.label}</dt><dd className="m-0 font-mono font-bold">{f.value}</dd></div>)}
      </dl>
      {band && (
        <div className={`col-span-2 flex justify-between px-2.5 py-1 text-[15px] font-bold tracking-[0.04em] ${band.outline ? "border-[3px] border-[#000] bg-[#fff] text-[#000]" : "bg-[#000] text-[#fff]"}`}>
          <span>{band.text}</span>{band.right && <span>{band.right}</span>}
        </div>
      )}
    </div>
  );
}

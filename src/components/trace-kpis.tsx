import { Explain } from "@/components/info-tip";

/** The figures at the top of an item on the Traceability screen, as plain numbers. */
export function Kpis({ rows }: { rows: { label: string; value: string; sub: string }[] }) {
  if (rows.length === 0) return null;
  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-4">
      {rows.map((k) => (
        <div key={k.label} className="flex min-w-0 flex-col">
          <dt className="text-sm text-ink-2">{k.label} <Explain word={k.label} /></dt>
          <dd className="flex flex-col"><span className="text-base font-semibold [overflow-wrap:anywhere] lg:text-[19px]">{k.value}</span><span className="text-sm text-ink-2">{k.sub}</span></dd>
        </div>
      ))}
    </dl>
  );
}

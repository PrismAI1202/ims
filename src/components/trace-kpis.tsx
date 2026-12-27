/** The figures at the top of a recall or a list on the Traceability screen. */
export function Kpis({ rows }: { rows: { label: string; value: string; sub: string }[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-2.5 md:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
      {rows.map((k) => (
        <div key={k.label} className="flex min-w-0 flex-col gap-0.5 rounded-[10px] border border-line px-3.5 py-3">
          <span className="text-xs font-medium text-ink-3">{k.label}</span>
          <span className="font-mono text-xl font-semibold [overflow-wrap:anywhere]">{k.value}</span>
          <span className="text-xs text-ink-3">{k.sub}</span>
        </div>
      ))}
    </div>
  );
}

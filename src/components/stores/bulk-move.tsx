"use client";

import Link from "next/link";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, GripVertical, X } from "lucide-react";
import { Form } from "@/components/form";
import { btnCls, btnSecondaryCls } from "@/components/flash";
import { cn } from "@/components/ui/cn";
import { SidePanel } from "@/components/side-panel";

export interface BoardLot { lotNumber: string; itemCode: string; itemName: string; uom: string; max: number; received: string; packNo?: number | null }
export interface BoardBin { code: string; items: string[]; lots: BoardLot[] }
interface Move { lotNumber: string; fromCode: string; toCode: string; qty: number; itemCode: string; uom: string }

const keyOf = (lot: string, bin: string) => `${lot}@${bin}`;
const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });
const chip = "rounded-md px-1.5 py-0.5 text-[11px] font-semibold";

/**
 * Stores · Move stock, the bulk board. Pick the item at the top: bins on the left that hold it light up with its lots. Type how much
 * of a lot to move and drag it onto a bin on the right. Tick several lots (or "Tick all") and one drag, or a tap on a bin, moves them all. Every queued move is drawn as an arrow across
 * the dashed line and listed below; Confirm saves them all at once, or none (transferMany).
 */
export function BulkMove({ bins, initialItem, action, back, cancelHref }: {
  bins: BoardBin[]; initialItem?: string; action: React.ComponentProps<typeof Form>["action"]; back: string; cancelHref: string;
}) {
  const items = useMemo(() => {
    const m = new Map<string, { code: string; name: string; bins: number }>();
    for (const b of bins) for (const code of new Set(b.lots.map((l) => l.itemCode))) {
      const l = b.lots.find((x) => x.itemCode === code)!;
      m.set(code, { code, name: l.itemName, bins: (m.get(code)?.bins ?? 0) + 1 });
    }
    return [...m.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [bins]);
  const [item, setItem] = useState(initialItem && items.some((i) => i.code === initialItem) ? initialItem : "");
  const [moves, setMoves] = useState<Move[]>([]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [over, setOver] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const lotByKey = useMemo(() => {
    const m = new Map<string, { lot: BoardLot; bin: string }>();
    for (const b of bins) for (const l of b.lots) m.set(keyOf(l.lotNumber, b.code), { lot: l, bin: b.code });
    return m;
  }, [bins]);
  const queuedOut = (k: string) => moves.filter((m) => keyOf(m.lotNumber, m.fromCode) === k).reduce((a, m) => a + m.qty, 0);
  const left = (k: string) => Math.max((lotByKey.get(k)?.lot.max ?? 0) - queuedOut(k), 0);
  const qtyFor = (k: string) => {
    const t = typed[k];
    return t === undefined || t === "" ? left(k) : Number(t);
  };

  const holds = (b: BoardBin) => !item || b.lots.some((l) => l.itemCode === item);
  const fromBins = [...bins.filter(holds), ...(item ? bins.filter((b) => !holds(b)) : [])];
  const selBins = new Set([...sel].map((k) => lotByKey.get(k)?.bin));
  const toggle = (k: string) => setSel((s0) => { const n = new Set(s0); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const selectAll = (keys: string[]) => setSel((s0) => {
    const n = new Set(s0);
    const all = keys.every((k) => n.has(k));
    for (const k of keys) if (all) n.delete(k); else n.add(k);
    return n;
  });
  // Lots that can still be moved, for the current item filter.
  const movableKeys = (b: BoardBin) => b.lots.filter((l) => (!item || l.itemCode === item) && left(keyOf(l.lotNumber, b.code)) > 0).map((l) => keyOf(l.lotNumber, b.code));
  const shownKeys = bins.flatMap(movableKeys);

  // Moves every lot given (all ticked ones, or the one dragged) into one bin, each at its own quantity; the rest stay ticked with why.
  const drop = useCallback((keys: string[], toCode: string) => {
    setOver(null);
    const add: Move[] = [];
    const why: string[] = [];
    const done: string[] = [];
    for (const k of keys) {
      const src = lotByKey.get(k);
      if (!src) continue;
      if (src.bin === toCode) { why.push(`${src.lot.lotNumber} is already in ${toCode}`); continue; }
      const qty = qtyFor(k);
      const avail = left(k);
      if (!(qty > 0)) { why.push(`type how much of ${src.lot.lotNumber} to move`); continue; }
      if (qty > avail + 1e-9) { why.push(`only ${fmt(avail)} ${src.lot.uom} of ${src.lot.lotNumber} is left in ${src.bin}`); continue; }
      add.push({ lotNumber: src.lot.lotNumber, fromCode: src.bin, toCode, qty, itemCode: src.lot.itemCode, uom: src.lot.uom });
      done.push(k);
    }
    setNote(why.length ? `Not moved: ${why.join("; ")}.` : null);
    if (add.length === 0) return;
    setMoves((ms) => {
      const out = [...ms];
      for (const a of add) {
        const i = out.findIndex((m) => m.lotNumber === a.lotNumber && m.fromCode === a.fromCode && m.toCode === a.toCode);
        if (i >= 0) out[i] = { ...out[i], qty: out[i].qty + a.qty }; else out.push(a);
      }
      return out;
    });
    setTyped((t) => { const n = { ...t }; for (const k of done) delete n[k]; return n; });
    setSel((s0) => { const n = new Set(s0); for (const k of done) n.delete(k); return n; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lotByKey, moves, typed]);
  const ticked = [...sel];

  // Arrows: from the lot card on the left to the bin on the right, drawn in the board's own coordinates (so scrolling needs no redraw).
  const boardRef = useRef<HTMLDivElement>(null);
  // Elements the arrows start and end at, kept in one stable map (filled by callback refs).
  const [els] = useState(() => new Map<string, HTMLElement>());
  const reg = (id: string) => (el: HTMLElement | null) => { if (el) els.set(id, el); else els.delete(id); };
  const [paths, setPaths] = useState<{ d: string; x: number; y: number; label: string; key: string }[]>([]);
  const redraw = useCallback(() => {
    const board = boardRef.current;
    if (!board) return;
    const o = board.getBoundingClientRect();
    const out: typeof paths = [];
    moves.forEach((m, i) => {
      const a = els.get(`L:${keyOf(m.lotNumber, m.fromCode)}`) ?? els.get(`B:${m.fromCode}`);
      const b = els.get(`R:${m.toCode}`);
      if (!a || !b || a.offsetParent === null || b.offsetParent === null) return;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const x1 = ra.right - o.left, y1 = ra.top + ra.height / 2 - o.top;
      const x2 = rb.left - o.left - 4, y2 = rb.top + rb.height / 2 - o.top;
      const dx = Math.max((x2 - x1) / 2, 30);
      // The quantity sits on the dashed line, where no bin is under it.
      const line = els.get("gap")?.getBoundingClientRect();
      const lx = line ? line.left + line.width / 2 - o.left : (x1 + x2) / 2;
      const t = Math.min(Math.max((lx - x1) / Math.max(x2 - x1, 1), 0), 1);
      out.push({ d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`, x: lx, y: y1 + (y2 - y1) * (3 * t * t - 2 * t * t * t), label: `${fmt(m.qty)} ${m.uom}`, key: `${i}` });
    });
    setPaths(out);
  }, [moves, els]);
  useLayoutEffect(() => {
    redraw();
    const board = boardRef.current;
    if (!board) return;
    const ro = new ResizeObserver(redraw);
    ro.observe(board);
    window.addEventListener("resize", redraw);
    return () => { ro.disconnect(); window.removeEventListener("resize", redraw); };
  }, [redraw, item]);

  const incoming = (code: string) => moves.filter((m) => m.toCode === code);
  const total = moves.length;

  const footer = (
    <div className="w-full space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Moves to make</h3>
        <span className="text-[13px] text-ink-3">{total === 0 ? "None yet." : `${total} move${total === 1 ? "" : "s"}, saved together: all or none.`}</span>
      </div>
      {moves.length > 0 && (
        <ul className="max-h-28 divide-y divide-line overflow-y-auto overscroll-contain">
          {moves.map((m, i) => (
            <li key={i} className="flex items-center gap-2 py-1.5 text-[13px]">
              <span className="font-mono">{m.lotNumber}</span>
              <span className="text-ink-3">{m.itemCode}</span>
              <span className="ml-auto flex items-center gap-1.5 font-mono"><span className="text-info-ink">{m.fromCode}</span><ArrowRight size={13} aria-hidden /><span className="text-ok-ink">{m.toCode}</span></span>
              <span className="w-28 text-right font-mono">{fmt(m.qty)} {m.uom}</span>
              <button type="button" onClick={() => setMoves((ms) => ms.filter((_, j) => j !== i))} aria-label={`Take back the move of ${m.lotNumber} to ${m.toCode}`}
                className="grid size-7 cursor-pointer place-items-center rounded-md text-ink-3 hover:bg-danger-bg hover:text-danger-ink"><X size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <Form action={action} className="flex flex-wrap gap-2">
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="payload" value={JSON.stringify(moves.map(({ lotNumber, fromCode, toCode, qty }) => ({ lotNumber, fromCode, toCode, qty })))} />
        <button className={btnCls} disabled={total === 0}>Confirm {total || ""} move{total === 1 ? "" : "s"}</button>
        {total > 0 && <button type="button" onClick={() => setMoves([])} className={btnSecondaryCls}>Clear</button>}
        <Link href={cancelHref} scroll={false} className={btnSecondaryCls}>Cancel</Link>
      </Form>
    </div>
  );

  // A full-screen panel: the body (item chips and the two sides) scrolls, the moves and Confirm stay at the bottom.
  return (
    <SidePanel full title="Move stock" subtitle="Drag lots from the bins on the left to the bins on the right, then confirm." closeHref={cancelHref} footer={footer}>
      {/* What to move */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-ink-3">Item to move</span>
        <button type="button" onClick={() => setItem("")} aria-pressed={!item}
          className={cn("min-h-9 cursor-pointer rounded-full border px-3 text-[13px] font-semibold", !item ? "border-ink bg-ink text-white" : "border-border bg-white text-ink-2")}>All items</button>
        {items.map((i) => (
          <button key={i.code} type="button" onClick={() => setItem(i.code)} aria-pressed={item === i.code} title={i.name}
            className={cn("min-h-9 cursor-pointer rounded-full border px-3 font-mono text-[13px]", item === i.code ? "border-accent bg-accent text-white" : "border-border bg-white text-ink hover:border-border-strong")}>
            {i.code} <span className={cn("ml-1 font-sans text-[11px]", item === i.code ? "text-white/80" : "text-ink-3")}>{i.bins} bin{i.bins === 1 ? "" : "s"}</span>
          </button>
        ))}
      </div>
      <p className="text-[13px] text-ink-2">
        {ticked.length > 0 ? <><b>{ticked.length} lot{ticked.length === 1 ? "" : "s"} ticked.</b> Drag one of them, or tap a bin on the right, to move them all there, each at its own quantity. <button type="button" onClick={() => setSel(new Set())} className="font-semibold text-accent">Untick all</button></>
          : <>Tick one or more lots (set each quantity), then drag onto a bin on the right or tap the bin. {shownKeys.length > 1 && <button type="button" onClick={() => selectAll(shownKeys)} className="font-semibold text-accent">Tick all {shownKeys.length} shown</button>}</>}
      </p>
      {note && <p role="alert" className="rounded-lg bg-warn-bg px-3 py-2 text-[13px] text-warn-ink">{note}</p>}

      <div className="rounded-[10px] border border-line bg-surface">
        <div ref={boardRef} className="relative grid gap-4 p-3 md:grid-cols-[minmax(0,1fr)_88px_minmax(0,1fr)] md:gap-0">
          {/* From */}
          <section aria-label="From bins" className="space-y-2">
            <h3 className="sticky -top-4 z-10 bg-surface py-1 md:-top-6 text-xs font-semibold uppercase tracking-wide text-info-ink">From</h3>
            {fromBins.map((b) => {
              const has = holds(b);
              const lots = b.lots.filter((l) => !item || l.itemCode === item);
              if (!has) return (
                <div key={b.code} ref={reg(`B:${b.code}`)} className="flex items-center justify-between rounded-lg border border-dashed border-line px-3 py-1.5 opacity-50">
                  <span className="font-mono text-[12px]">{b.code}</span>
                  <span className="text-[11px] text-ink-3">{b.items.length ? `no ${item}` : "empty"}</span>
                </div>
              );
              return (
                <div key={b.code} ref={reg(`B:${b.code}`)} className={cn("space-y-1.5 rounded-[10px] border bg-surface p-2.5", item ? "border-accent ring-1 ring-accent/30" : "border-line")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[13px] font-medium">{b.code}</span>
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[11px] text-ink-3">{b.items.join(", ")}</span>
                      {movableKeys(b).length > 1 && (
                        <button type="button" onClick={() => selectAll(movableKeys(b))} className="shrink-0 text-[11px] font-semibold text-accent">
                          {movableKeys(b).every((k) => sel.has(k)) ? "Untick all" : "Tick all"}
                        </button>
                      )}
                    </span>
                  </div>
                  {lots.length === 0 && <p className="text-[12px] text-ink-3">Nothing here can be moved (QC, rejected or in labelled boxes).</p>}
                  {lots.map((l) => {
                    const k = keyOf(l.lotNumber, b.code);
                    const avail = left(k);
                    const gone = avail <= 0;
                    return (
                      <div key={k} ref={reg(`L:${k}`)} draggable={!gone}
                        onDragStart={(e) => {
                          // A ticked lot carries every ticked lot with it; an unticked one goes alone.
                          const keys = sel.has(k) ? [...sel] : [k];
                          e.dataTransfer.setData("text/plain", JSON.stringify(keys)); e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => setOver(null)}
                        onClick={(e) => { if (gone || (e.target as HTMLElement).closest("input[type=number]")) return; toggle(k); }}
                        className={cn("flex items-center gap-2 rounded-lg border bg-white px-2 py-1.5",
                          gone ? "border-line opacity-45" : "cursor-grab border-border hover:border-info-ink active:cursor-grabbing",
                          sel.has(k) && "border-info-ink bg-info-bg ring-2 ring-info-ink/40")}>
                        <GripVertical size={15} className="shrink-0 text-ink-3" aria-hidden />
                        <input type="checkbox" checked={sel.has(k)} disabled={gone} onChange={() => toggle(k)} onClick={(e) => e.stopPropagation()}
                          aria-label={`Tick ${l.lotNumber} in ${b.code}`} className="size-4 shrink-0 cursor-pointer accent-[var(--color-info-ink)]" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-[12px]">{l.lotNumber}{!item && <span className="ml-1 font-sans text-ink-3">· {l.itemCode}</span>}</div>
                          <div className="text-[11px] text-ink-3">
                            {gone ? "all of it queued" : <>{fmt(avail)} {l.uom} to move</>}{avail < l.max && !gone ? ` of ${fmt(l.max)}` : ""} · rec. {l.received}
                          </div>
                        </div>
                        {!gone && (
                          <label className="flex shrink-0 items-center gap-1 text-[11px] text-ink-3">
                            <span className="sr-only">Quantity of {l.lotNumber} to move</span>
                            <input type="number" inputMode="decimal" step="any" min="0" max={avail} value={typed[k] ?? String(avail)}
                              onChange={(e) => setTyped((t) => ({ ...t, [k]: e.target.value }))}
                              className="h-8 w-20 rounded-md border border-border bg-white px-1.5 text-right font-mono text-[12px]" />
                            {l.uom}
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </section>

          {/* The dashed line between the two sides */}
          <div aria-hidden ref={reg("gap")} className="hidden justify-center md:flex"><div className="h-full border-l-2 border-dashed border-border-strong" /></div>

          {/* To */}
          <section aria-label="To bins" className="space-y-2">
            <h3 className="sticky -top-4 z-10 bg-surface py-1 md:-top-6 text-xs font-semibold uppercase tracking-wide text-ok-ink">To</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
              {bins.map((b) => {
                const inc = incoming(b.code);
                const same = ticked.length > 0 && selBins.size === 1 && selBins.has(b.code);
                const hasItem = item && b.items.includes(item);
                return (
                  <div key={b.code} ref={reg(`R:${b.code}`)} role="button" tabIndex={0}
                    aria-label={`Move into ${b.code}`}
                    onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== b.code) setOver(b.code); }}
                    onDragLeave={() => setOver((o) => (o === b.code ? null : o))}
                    onDrop={(e) => {
                      e.preventDefault();
                      let keys: string[] = [];
                      try { keys = JSON.parse(e.dataTransfer.getData("text/plain")) as string[]; } catch { /* not one of ours */ }
                      if (Array.isArray(keys) && keys.length) drop(keys, b.code);
                    }}
                    onClick={() => { if (ticked.length && !same) drop(ticked, b.code); }}
                    onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && ticked.length && !same) { e.preventDefault(); drop(ticked, b.code); } }}
                    className={cn("flex min-h-[76px] flex-col gap-1 rounded-[10px] border p-2.5 transition-colors",
                      over === b.code ? "border-2 border-ok-ink bg-ok-bg" : inc.length ? "border-ok-ink bg-ok-bg/50" : b.items.length ? "border-line bg-surface" : "border-dashed border-border-strong bg-surface",
                      ticked.length > 0 && !same && "cursor-pointer hover:border-ok-ink", same && "opacity-40")}>
                    <span className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[13px] font-medium">{b.code}</span>
                      {hasItem && <span className={cn(chip, "bg-info-bg text-info-ink")}>has {item}</span>}
                    </span>
                    <span className="truncate text-[11px] text-ink-3">{b.items.length ? b.items.join(", ") : "Empty"}</span>
                    {inc.map((m, i) => (
                      <span key={i} className="flex items-center gap-1 font-mono text-[11px] text-ok-ink">
                        <span className="min-w-0 flex-1 truncate" title={`${fmt(m.qty)} ${m.uom} ${m.lotNumber} from ${m.fromCode}`}>+ {fmt(m.qty)} {m.uom} {m.lotNumber}</span>
                        {/* Wrong bin: take this move back here; the lot goes back to the left, ready to move again. */}
                        <button type="button" onClick={(e) => { e.stopPropagation(); setMoves((ms) => ms.filter((x) => x !== m)); }}
                          onKeyDown={(e) => e.stopPropagation()}
                          aria-label={`Take back ${m.lotNumber} from ${b.code}`} title="Take back this move"
                          className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-ink-3 hover:bg-danger-bg hover:text-danger-ink"><X size={12} /></button>
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Arrows for the queued moves */}
          <svg aria-hidden className="pointer-events-none absolute inset-0 hidden h-full w-full overflow-visible md:block">
            <defs>
              <marker id="bm-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" className="fill-ok-ink" />
              </marker>
            </defs>
            {paths.map((p) => (
              <g key={p.key}>
                <path d={p.d} fill="none" strokeWidth={2} strokeOpacity={0.75} className="stroke-ok-ink" markerEnd="url(#bm-head)" />
                <g transform={`translate(${p.x},${p.y})`}>
                  <rect x={-34} y={-10} width={68} height={20} rx={10} className="fill-white stroke-ok-ink" strokeWidth={1} />
                  <text textAnchor="middle" dy="4" className="fill-ok-ink font-mono text-[10px]">{p.label}</text>
                </g>
              </g>
            ))}
          </svg>
        </div>
      </div>

    </SidePanel>
  );
}

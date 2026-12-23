import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Chart, Op, Peer, Range, Sheet } from '../../shared/types.ts';
import { isError, isSpark } from '../../shared/types.ts';
import { addr, colName, contains, key, normalize, rangeName } from '../../shared/address.ts';
import type { Engine } from '../../shared/formula/engine.ts';
import { showCell } from '../lib/commands.ts';
import { Spark } from './ChartView.tsx';
import { ChartCard } from './ChartCard.tsx';
import { FormulaInput, type Leave } from './FormulaInput.tsx';

export const ROW_H = 25;
const HEAD_H = 25;
const HEAD_W = 46;
export const COL_W = 100;

export interface Spot { r: number; c: number }
export interface Selection { anchor: Spot; focus: Spot }
export interface Draft { sheet: string; r: number; c: number; text: string; caret: number; where: 'cell' | 'bar'; typed: boolean }
export interface Mark { range: Range; color: string }

interface Props {
  sheet: Sheet;
  engine: Engine;
  version: number;
  sel: Selection;
  draft: Draft | null;
  peers: Peer[];
  marks: Mark[];
  found: string | null;
  chart: string | null;
  gridRef: React.RefObject<HTMLDivElement | null>;
  onSelect: (sel: Selection) => void;
  /** Returns true when the click was used to put a reference in the formula. */
  onPoint: (spot: Spot, extend: boolean) => boolean;
  onEdit: () => void;
  onDraft: (d: Partial<Draft>) => void;
  onCommit: (go: Leave) => void;
  onCancel: () => void;
  onFill: (to: Range) => void;
  onOps: (ops: Op[]) => void;
  onMenu: (x: number, y: number, on: 'cell' | 'row' | 'col') => void;
  onChart: (id: string | null) => void;
}

/** Running left edges of the columns; the last entry is the full width. */
const edges = (sheet: Sheet) => {
  const out = [0];
  for (let c = 0; c < sheet.cols; c++) out.push(out[c] + (sheet.widths[c] ?? COL_W));
  return out;
};
/** Binary search for the column under an x position. */
function columnAt(xs: number[], x: number): number {
  let lo = 0, hi = xs.length - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (xs[m] <= x) lo = m; else hi = m - 1; }
  return lo;
}

export function Grid(p: Props) {
  const { sheet, engine, sel, draft, gridRef } = p;
  const xs = useMemo(() => edges(sheet), [sheet, p.version]);
  const [win, setWin] = useState({ r0: 0, r1: 40, c0: 0, c1: 20 });
  const [resize, setResize] = useState<{ c: number; w: number } | null>(null);
  const [fillTo, setFillTo] = useState<Range | null>(null);
  const range = normalize({ r1: sel.anchor.r, c1: sel.anchor.c, r2: sel.focus.r, c2: sel.focus.c });
  const drag = useRef<'select' | 'point' | 'row' | 'col' | null>(null);

  const measure = useCallback(() => {
    const el = gridRef.current;
    if (!el) return;
    const r0 = Math.max(0, Math.floor(el.scrollTop / ROW_H) - 6), r1 = Math.min(sheet.rows - 1, Math.ceil((el.scrollTop + el.clientHeight) / ROW_H) + 6);
    const c0 = Math.max(0, columnAt(xs, el.scrollLeft) - 2), c1 = Math.min(sheet.cols - 1, columnAt(xs, el.scrollLeft + el.clientWidth) + 1);
    setWin((w) => (w.r0 === r0 && w.r1 === r1 && w.c0 === c0 && w.c1 === c1 ? w : { r0, r1, c0, c1 }));
  }, [xs, sheet.rows, sheet.cols, gridRef]);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    const o = new ResizeObserver(measure);
    o.observe(gridRef.current!);
    return () => o.disconnect();
  }, [measure, gridRef]);

  // Keep the moving end of the selection in view.
  useLayoutEffect(() => {
    const el = gridRef.current!;
    if (drag.current === 'row' || drag.current === 'col') return;
    const { r, c } = sel.focus, x = xs[c], w = (xs[c + 1] ?? x) - x, y = r * ROW_H;
    const vw = el.clientWidth - HEAD_W, vh = el.clientHeight - HEAD_H;
    if (x < el.scrollLeft || w > vw) el.scrollLeft = x; else if (x + w > el.scrollLeft + vw) el.scrollLeft = x + w - vw + 2;
    if (y < el.scrollTop) el.scrollTop = y; else if (y + ROW_H > el.scrollTop + vh) el.scrollTop = y + ROW_H - vh + 2;
  }, [sel.focus.r, sel.focus.c, sheet.id]);

  const box = (g: Range) => {
    const c2 = Math.min(g.c2, sheet.cols - 1), r2 = Math.min(g.r2, sheet.rows - 1);
    return { left: xs[Math.min(g.c1, sheet.cols - 1)], top: g.r1 * ROW_H, width: Math.max(0, xs[c2 + 1] - xs[Math.min(g.c1, sheet.cols - 1)]), height: Math.max(0, (r2 - g.r1 + 1) * ROW_H) };
  };
  const spotAt = (e: { clientX: number; clientY: number }): Spot => {
    const el = gridRef.current!, b = el.getBoundingClientRect();
    const x = Math.max(b.left + HEAD_W, Math.min(e.clientX, b.left + el.clientWidth - 1)) - b.left - HEAD_W + el.scrollLeft;
    const y = Math.max(b.top + HEAD_H, Math.min(e.clientY, b.top + el.clientHeight - 1)) - b.top - HEAD_H + el.scrollTop;
    return { r: Math.max(0, Math.min(sheet.rows - 1, Math.floor(y / ROW_H))), c: columnAt(xs, x) };
  };
  /** Follows the pointer until it is released, scrolling when it nears an edge. */
  const track = (e: React.PointerEvent, move: (s: Spot) => void, done?: () => void) => {
    let last = { clientX: e.clientX, clientY: e.clientY }, moved = false, frame = 0;
    const el = gridRef.current!;
    const tick = () => {
      const b = el.getBoundingClientRect();
      const dx = last.clientX > b.right - 20 ? 14 : last.clientX < b.left + HEAD_W ? -14 : 0, dy = last.clientY > b.bottom - 20 ? 12 : last.clientY < b.top + HEAD_H ? -12 : 0;
      if (moved && (dx || dy)) { el.scrollBy(dx, dy); move(spotAt(last)); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const onMove = (ev: PointerEvent) => { moved = true; last = { clientX: ev.clientX, clientY: ev.clientY }; move(spotAt(ev)); };
    const stop = () => {
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', onMove); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop);
      drag.current = null;
      done?.();
    };
    addEventListener('pointermove', onMove); addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
  };

  const down = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' || e.button === 1) return; // touch scrolls; taps arrive as clicks
    const s = spotAt(e);
    if (e.button === 2 && contains(range, s.r, s.c)) return;
    p.onChart(null);
    if (p.onPoint(s, e.shiftKey)) { e.preventDefault(); drag.current = 'point'; return track(e, (t) => p.onPoint(t, true)); }
    e.preventDefault();
    if (draft) p.onCommit('stay');
    gridRef.current!.focus({ preventScroll: true });
    const anchor = e.shiftKey ? sel.anchor : s;
    p.onSelect({ anchor, focus: s });
    drag.current = 'select';
    if (e.button === 0) track(e, (t) => p.onSelect({ anchor, focus: t }));
  };
  const tap = (e: React.MouseEvent) => {
    if ((e.nativeEvent as PointerEvent).pointerType !== 'touch') return;
    const s = spotAt(e);
    if (p.onPoint(s, false)) return;
    p.onChart(null);
    if (!draft && s.r === sel.anchor.r && s.c === sel.anchor.c) return p.onEdit();
    if (draft) p.onCommit('stay');
    p.onSelect({ anchor: s, focus: s });
  };
  const header = (e: React.PointerEvent, axis: 'row' | 'col', i: number) => {
    if (e.button === 2 && (axis === 'row' ? range.r1 <= i && i <= range.r2 && range.c2 - range.c1 + 1 === sheet.cols : range.c1 <= i && i <= range.c2 && range.r2 - range.r1 + 1 === sheet.rows)) return;
    e.preventDefault();
    if (draft) p.onCommit('stay');
    p.onChart(null);
    gridRef.current!.focus({ preventScroll: true });
    drag.current = axis;
    const from = e.shiftKey ? (axis === 'row' ? sel.anchor.r : sel.anchor.c) : i;
    const pick = (to: number) => p.onSelect(axis === 'row'
      ? { anchor: { r: from, c: 0 }, focus: { r: to, c: sheet.cols - 1 } }
      : { anchor: { r: 0, c: from }, focus: { r: sheet.rows - 1, c: to } });
    pick(i);
    if (e.button === 0) track(e, (s) => { drag.current = axis; pick(axis === 'row' ? s.r : s.c); });
  };
  const startResize = (e: React.PointerEvent, c: number) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = xs[c + 1] - xs[c];
    let w = w0;
    const move = (ev: PointerEvent) => { w = Math.round(Math.max(30, Math.min(1000, w0 + ev.clientX - x0))); setResize({ c, w }); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); setResize(null); if (w !== w0) p.onOps([{ t: 'width', s: sheet.id, c, w }]); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  /** Double-click on a column edge: fit the widest text. */
  const autoFit = (c: number) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    let w = 40;
    for (let r = 0; r < sheet.rows; r++) {
      const cell = sheet.cells[key(r, c)];
      if (!cell?.v) continue;
      ctx.font = `${cell.f?.b ? 600 : 400} 13px ${getComputedStyle(gridRef.current!).fontFamily}`;
      w = Math.max(w, Math.ceil(ctx.measureText(showCell(sheet, engine, r, c)).width) + 16);
    }
    p.onOps([{ t: 'width', s: sheet.id, c, w: Math.min(600, w) }]);
  };
  const startFill = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const touch = e.pointerType === 'touch';
    let to: Range = range;
    track(e, (s) => {
      if (touch) return p.onSelect({ anchor: sel.anchor, focus: s });
      const dy = Math.max(s.r - range.r2, range.r1 - s.r, 0), dx = Math.max(s.c - range.c2, range.c1 - s.c, 0);
      to = dy >= dx
        ? { ...range, r1: Math.min(range.r1, s.r), r2: Math.max(range.r2, s.r) }
        : { ...range, c1: Math.min(range.c1, s.c), c2: Math.max(range.c2, s.c) };
      setFillTo(to);
    }, () => { setFillTo(null); if (!touch && to !== range) p.onFill(to); });
  };

  const cols = [], rows = [], cells = [];
  for (let c = win.c0; c <= Math.min(win.c1, sheet.cols - 1); c++) cols.push(c);
  for (let r = win.r0; r <= Math.min(win.r1, sheet.rows - 1); r++) rows.push(r);
  for (const r of rows) for (const c of cols) {
    const cell = sheet.cells[key(r, c)];
    if (!cell) continue;
    const v = engine.get(sheet.id, r, c), text = showCell(sheet, engine, r, c), f = cell.f;
    const w = xs[c + 1] - xs[c];
    // Long text runs over empty neighbours, as people expect.
    let room = w;
    if (typeof v === 'string' && (!f?.align || f.align === 'left') && text.length * 6 > w) {
      for (let k = c + 1; k < sheet.cols && room < 1200 && !sheet.cells[key(r, k)]?.v; k++) room += xs[k + 1] - xs[k];
    }
    const align = f?.align ?? (typeof v === 'number' ? 'right' : typeof v === 'boolean' || isError(v) ? 'center' : 'left');
    cells.push(<Cell key={key(r, c)} x={xs[c]} y={r * ROW_H} w={w} room={room} text={text} align={align} error={isError(v)} bold={!!f?.b} italic={!!f?.i}
      line={`${f?.u ? 'underline ' : ''}${f?.s ? 'line-through' : ''}`} color={f?.color} bg={f?.bg} spark={isSpark(v) ? v.spark.join() : undefined} />);
  }
  const edit = draft?.sheet === sheet.id && draft.where === 'cell' ? draft : null;
  const active = sheet.cells[key(sel.anchor.r, sel.anchor.c)];
  const total = xs[xs.length - 1];

  return (
    <div className="grid" ref={gridRef} tabIndex={0} onScroll={measure} role="grid" aria-label={sheet.name} aria-rowcount={sheet.rows} aria-colcount={sheet.cols}>
      <div className="sizer" style={{ width: HEAD_W + total + 60 }}>
        <div className="heads">
          <button className="corner" aria-label="Select everything" onClick={() => p.onSelect({ anchor: { r: 0, c: 0 }, focus: { r: sheet.rows - 1, c: sheet.cols - 1 } })} />
          {cols.map((c) => (
            <div key={c} className={`head ${c >= range.c1 && c <= range.c2 ? 'on' : ''}`} style={{ left: HEAD_W + xs[c], width: xs[c + 1] - xs[c] }}
              onPointerDown={(e) => header(e, 'col', c)} onContextMenu={(e) => { e.preventDefault(); p.onMenu(e.clientX, e.clientY, 'col'); }}>
              {colName(c)}
              <i onPointerDown={(e) => startResize(e, c)} onDoubleClick={() => autoFit(c)} />
            </div>
          ))}
        </div>
        <div className="body" style={{ height: sheet.rows * ROW_H }}>
          <div className="rows">
            {rows.map((r) => (
              <div key={r} className={`head ${r >= range.r1 && r <= range.r2 ? 'on' : ''}`} style={{ top: r * ROW_H }}
                onPointerDown={(e) => header(e, 'row', r)} onContextMenu={(e) => { e.preventDefault(); p.onMenu(e.clientX, e.clientY, 'row'); }}>{r + 1}</div>
            ))}
          </div>
          <div className="cells" style={{ left: HEAD_W, width: total }} onPointerDown={down} onClick={tap}
            onDoubleClick={(e) => { if (!draft && (e.target as HTMLElement).closest('.chart') === null) p.onEdit(); }}
            onContextMenu={(e) => { e.preventDefault(); p.onMenu(e.clientX, e.clientY, 'cell'); }}>
            {cols.map((c) => <div key={c} className="vline" style={{ left: xs[c + 1] - 1 }} />)}
            {cells}
            <div className="sel" style={box(range)} />
            <div className="active" style={box({ r1: sel.anchor.r, c1: sel.anchor.c, r2: sel.anchor.r, c2: sel.anchor.c })} role="gridcell" aria-selected="true"
              aria-label={`${addr(sel.anchor.r, sel.anchor.c)} ${showCell(sheet, engine, sel.anchor.r, sel.anchor.c)}`} />
            {p.found && (() => { const [r, c] = p.found.split(',').map(Number); return <div className="found" style={box({ r1: r, c1: c, r2: r, c2: c })} />; })()}
            {fillTo && <div className="filling" style={box(fillTo)} />}
            {p.marks.map((m, i) => <div key={i} className="mark" style={{ ...box(m.range), '--mark': m.color } as React.CSSProperties} />)}
            {p.peers.map((q) => q.range && q.range.r1 < sheet.rows && q.range.c1 < sheet.cols && (
              <div key={q.id} className="peer" style={{ ...box(q.range), '--mark': q.color } as React.CSSProperties}><span className={q.range.r1 === 0 ? 'below' : ''}>{q.name}</span></div>
            ))}
            {!edit && !fillTo && (() => { const b = box(range); return <div className="handle" title="Drag to fill" style={{ left: b.left + b.width - 5, top: b.top + b.height - 5 }} onPointerDown={startFill} />; })()}
            {sheet.charts.map((c: Chart) => (
              <ChartCard key={c.id} chart={c} sheet={sheet} engine={engine} version={p.version} selected={p.chart === c.id} onSelect={() => { if (draft) p.onCommit('stay'); p.onChart(c.id); }}
                onChange={(chart) => p.onOps([{ t: 'chart', s: sheet.id, id: c.id, chart }])} />
            ))}
            {edit && (
              <div className="editing" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                style={{ left: xs[edit.c], top: edit.r * ROW_H, minWidth: xs[edit.c + 1] - xs[edit.c] + 1 }}>
                <FormulaInput className="cell-input" label={`Edit ${addr(edit.r, edit.c)}`} value={edit.text} caret={edit.caret} active arrows={edit.typed}
                  style={{ width: Math.max(xs[edit.c + 1] - xs[edit.c] + 1, Math.min(520, Math.max(...edit.text.split('\n').map((l) => l.length)) * 7.6 + 22)), height: ROW_H * Math.max(1, edit.text.split('\n').length) + 1, fontWeight: active?.f?.b ? 600 : 400 }}
                  onChange={(text, caret) => p.onDraft({ text, caret })} onCaret={(caret) => p.onDraft({ caret })} onCommit={p.onCommit} onCancel={p.onCancel} />
              </div>
            )}
          </div>
        </div>
        <button className="more-rows" style={{ marginLeft: HEAD_W + 8 }} onClick={() => p.onOps([{ t: 'ins', s: sheet.id, axis: 'r', at: sheet.rows, n: 200 }])}>Add 200 rows</button>
      </div>
      {resize && <div className="resize-tip">Column {colName(resize.c)}: {resize.w}px</div>}
      <span className="sr" aria-live="polite">{rangeName(range)}</span>
    </div>
  );
}

interface CellProps { x: number; y: number; w: number; room: number; text: string; align: string; error: boolean; bold: boolean; italic: boolean; line: string; color?: string; bg?: string; spark?: string }
/** Memoised on plain values, so scrolling and typing only touch cells that changed. */
const Cell = memo(function Cell(p: CellProps) {
  return (
    <>
      {p.bg && <div className="cell-bg" style={{ left: p.x, top: p.y, width: p.w - 1, height: ROW_H - 1, background: p.bg }} />}
      <div className={`cell ${p.error ? 'error' : ''}`} style={{
        left: p.x, top: p.y, width: p.room, height: ROW_H, textAlign: p.align as 'left', color: p.color,
        fontWeight: p.bold ? 600 : undefined, fontStyle: p.italic ? 'italic' : undefined, textDecoration: p.line.trim() || undefined,
      }}>{p.spark !== undefined ? <Spark values={p.spark ? p.spark.split(',').map(Number) : []} w={p.w - 10} h={ROW_H - 2} /> : p.text}</div>
    </>
  );
});

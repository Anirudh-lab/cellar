import { useState } from 'react';
import type { Chart, ChartType, Sheet } from '../../shared/types.ts';
import type { Engine } from '../../shared/formula/engine.ts';
import { parseRange, rangeName } from '../../shared/address.ts';
import { ChartView } from './ChartView.tsx';
import { Icon } from './Icon.tsx';

interface Props { chart: Chart; sheet: Sheet; engine: Engine; version: number; selected: boolean; onSelect: () => void; onChange: (c: Chart | null) => void }

/** A chart that floats over the grid and can be moved, resized and retargeted. */
export function ChartCard({ chart, sheet, engine, version, selected, onSelect, onChange }: Props) {
  const [live, setLive] = useState<Chart | null>(null);
  const [text, setText] = useState<string | null>(null);
  const c = live ?? chart;

  const drag = (e: React.PointerEvent, apply: (dx: number, dy: number) => Chart) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    onSelect();
    const x = e.clientX, y = e.clientY;
    let next: Chart | null = null;
    const move = (ev: PointerEvent) => { next = apply(ev.clientX - x, ev.clientY - y); setLive(next); };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      setLive(null);
      if (next) onChange(next);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  const setRange = () => {
    const g = text === null ? null : parseRange(text);
    if (g && rangeName(g) !== rangeName(chart.range)) onChange({ ...chart, range: g });
    setText(null);
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className={`chart ${selected ? 'on' : ''}`} style={{ left: c.x, top: c.y, width: c.w, height: c.h }} onPointerDown={(e) => { stop(e); onSelect(); }} onClick={stop} onDoubleClick={stop} onContextMenu={stop} onKeyDown={stop}>
      <div className="chart-bar" onPointerDown={(e) => drag(e, (dx, dy) => ({ ...chart, x: Math.max(0, Math.round(chart.x + dx)), y: Math.max(0, Math.round(chart.y + dy)) }))}>
        <input key={chart.title} defaultValue={chart.title} placeholder="Chart title" aria-label="Chart title" onPointerDown={stop}
          onBlur={(e) => { if (e.target.value !== chart.title) onChange({ ...chart, title: e.target.value.slice(0, 200) }); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        {selected && (
          <div className="chart-tools" onPointerDown={stop}>
            <select value={chart.type} aria-label="Chart type" onChange={(e) => onChange({ ...chart, type: e.target.value as ChartType })}>
              <option value="column">Column</option><option value="line">Line</option><option value="area">Area</option><option value="pie">Pie</option>
            </select>
            <input className="chart-range" aria-label="Chart range" value={text ?? rangeName(chart.range)} onChange={(e) => setText(e.target.value)} onBlur={setRange} onKeyDown={(e) => { if (e.key === 'Enter') setRange(); }} />
            <button aria-label="Delete chart" title="Delete chart" onClick={() => onChange(null)}><Icon name="trash" size={16} /></button>
          </div>
        )}
      </div>
      <ChartView sheet={sheet} engine={engine} chart={c} version={version} />
      <i className="chart-resize" onPointerDown={(e) => drag(e, (dx, dy) => ({ ...chart, w: Math.max(260, Math.min(2000, Math.round(chart.w + dx))), h: Math.max(180, Math.min(1500, Math.round(chart.h + dy))) }))} />
    </div>
  );
}

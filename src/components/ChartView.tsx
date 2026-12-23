import { useMemo, useState } from 'react';
import type { Chart, Sheet } from '../../shared/types.ts';
import { colName } from '../../shared/address.ts';
import { plainNumber } from '../../shared/format.ts';
import type { Engine } from '../../shared/formula/engine.ts';
import { showCell } from '../lib/commands.ts';

const PALETTE = ['#7a1f3d', '#d9902f', '#2f7f79', '#4a5fa8', '#a2597c', '#7d8c3a', '#5b4a46', '#c4574a'];
interface Series { name: string; values: (number | null)[] }

/** Reads a range the way people lay data out: labels first, a header if there is one. */
export function readSeries(sheet: Sheet, engine: Engine, chart: Chart): { labels: string[]; series: Series[] } {
  const g = { ...chart.range, r2: Math.min(chart.range.r2, sheet.rows - 1), c2: Math.min(chart.range.c2, sheet.cols - 1) };
  const at = (r: number, c: number) => engine.get(sheet.id, r, c);
  const text = (r: number, c: number) => showCell(sheet, engine, r, c);
  const numeric = (r: number, c: number) => typeof at(r, c) === 'number';
  const wide = g.c2 > g.c1, tall = g.r2 > g.r1;

  if (!tall) { // a single row is one series
    const named = wide && !numeric(g.r1, g.c1), from = g.c1 + +named, cols = [];
    for (let c = from; c <= g.c2; c++) cols.push(c);
    const above = g.r1 > 0;
    // Look up for a header row of text to label the points with.
    let head = g.r1 - 1;
    while (above && head > 0 && cols.some((c) => numeric(head, c))) head--;
    return {
      labels: cols.map((c) => (above && !numeric(head, c) && text(head, c)) || colName(c)),
      series: [{ name: named ? text(g.r1, g.c1) : 'Series 1', values: cols.map((c) => (numeric(g.r1, c) ? at(g.r1, c) as number : null)) }],
    };
  }
  const labelled = wide && Array.from({ length: g.r2 - g.r1 }, (_, i) => numeric(g.r1 + 1 + i, g.c1)).filter(Boolean).length <= (g.r2 - g.r1) / 2;
  const first = g.c1 + +labelled;
  const header = !numeric(g.r1, g.c2) && text(g.r1, g.c2) !== '';
  const start = g.r1 + +header;
  const rows = [];
  for (let r = start; r <= g.r2; r++) rows.push(r);
  const series: Series[] = [];
  for (let c = first; c <= g.c2; c++) {
    series.push({ name: (header && text(g.r1, c)) || `Column ${colName(c)}`, values: rows.map((r) => (numeric(r, c) ? at(r, c) as number : null)) });
  }
  return { labels: rows.map((r, i) => (labelled ? text(r, g.c1) : String(i + 1))), series: series.slice(0, 12) };
}

/** Round axis steps: 1, 2 or 5 times a power of ten. */
function ticks(lo: number, hi: number): number[] {
  if (lo === hi) hi = lo + 1;
  const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  const out = [];
  for (let i = Math.floor(lo / step); i <= Math.ceil(hi / step); i++) out.push(+(i * step).toPrecision(12));
  return out;
}
const short = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export function ChartView({ sheet, engine, chart, version }: { sheet: Sheet; engine: Engine; chart: Chart; version: number }) {
  const { labels, series } = useMemo(() => readSeries(sheet, engine, chart), [sheet, engine, chart, version]);
  const [hover, setHover] = useState<number | null>(null);
  const W = chart.w, H = chart.h - 40;
  const all = series.flatMap((s) => s.values.filter((v) => v !== null));
  if (!all.length) return <p className="chart-empty">No numbers in this range yet.</p>;

  if (chart.type === 'pie') {
    const slices = series[0].values.map((v, i) => ({ v: Math.max(0, v ?? 0), label: labels[i], i })).filter((s) => s.v > 0);
    const total = slices.reduce((t, s) => t + s.v, 0);
    const R = Math.min(H / 2 - 12, W / 4), cx = R + 20, cy = H / 2;
    let a = -Math.PI / 2;
    const active = slices.find((s) => s.i === hover);
    return (
      <div className="chart-pie">
        <svg width={cx + R + 8} height={H} role="img" aria-label={chart.title}>
          {slices.map((s) => {
            const from = a, sweep = Math.min((s.v / total) * 2 * Math.PI, 2 * Math.PI - 1e-4);
            a += (s.v / total) * 2 * Math.PI;
            const p = (t: number, r: number) => `${cx + r * Math.cos(t)} ${cy + r * Math.sin(t)}`, big = +(sweep > Math.PI), hole = R * 0.58;
            return <path key={s.i} fill={PALETTE[s.i % PALETTE.length]} stroke="#fff" strokeWidth={2} opacity={hover === null || hover === s.i ? 1 : 0.35}
              onPointerEnter={() => setHover(s.i)} onPointerLeave={() => setHover(null)}
              d={`M${p(from, R)}A${R} ${R} 0 ${big} 1 ${p(from + sweep, R)}L${p(from + sweep, hole)}A${hole} ${hole} 0 ${big} 0 ${p(from, hole)}Z`} />;
          })}
          <text x={cx} y={cy + 5} textAnchor="middle" className="pie-mid">{active ? `${((active.v / total) * 100).toFixed(1)}%` : short.format(total)}</text>
        </svg>
        <ul className="legend side">{slices.map((s) => (
          <li key={s.i} onPointerEnter={() => setHover(s.i)} onPointerLeave={() => setHover(null)}><i style={{ background: PALETTE[s.i % PALETTE.length] }} />{s.label}</li>
        ))}</ul>
      </div>
    );
  }

  const bars = chart.type === 'column';
  const lo = Math.min(...all), hi = Math.max(...all);
  const zero = bars || chart.type === 'area' || lo < (hi - lo) * 1.5;
  const ys = ticks(zero ? Math.min(0, lo) : lo, zero ? Math.max(0, hi) : hi);
  const legend = series.length > 1;
  const L = 48, T = 10, B = 24, w = Math.max(10, W - L - 16), h = Math.max(10, H - T - B - (legend ? 22 : 0));
  const y0 = ys[0], y1 = ys[ys.length - 1];
  const y = (v: number) => T + h - ((v - y0) / (y1 - y0)) * h;
  const slot = w / labels.length;
  const x = (i: number) => L + slot * (i + 0.5);
  const base = y(Math.max(y0, Math.min(0, y1)));
  const every = Math.ceil(labels.length / Math.max(1, Math.floor(w / 52)));
  const barW = Math.min(28, (slot * 0.74) / series.length);
  return (
    <div className="chart-plot">
      <svg width={W} height={H - (legend ? 22 : 0)} role="img" aria-label={chart.title} onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => { const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / slot); setHover(i >= 0 && i < labels.length ? i : null); }}>
        {ys.map((v) => <g key={v}><line x1={L} x2={L + w} y1={y(v)} y2={y(v)} className={v === 0 ? 'axis' : 'gridline'} /><text x={L - 8} y={y(v) + 4} textAnchor="end">{short.format(v)}</text></g>)}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={T + h + 17} textAnchor="middle">{l.length > 9 ? `${l.slice(0, 8)}…` : l}</text>)}
        {hover !== null && !bars && <line x1={x(hover)} x2={x(hover)} y1={T} y2={T + h} className="axis" />}
        {series.map((s, k) => {
          const color = PALETTE[k % PALETTE.length];
          if (bars) return <g key={k} fill={color}>{s.values.map((v, i) => v !== null && (
            <rect key={i} x={x(i) + (k - series.length / 2) * barW + 0.5} width={Math.max(1, barW - 1)} y={Math.min(y(v), base)} height={Math.abs(y(v) - base)} rx={Math.min(2, barW / 4)} opacity={hover === null || hover === i ? 1 : 0.45} />
          ))}</g>;
          let d = '', pen = false;
          s.values.forEach((v, i) => { if (v === null) pen = false; else { d += `${pen ? 'L' : 'M'}${x(i)} ${y(v)}`; pen = true; } });
          const idx = s.values.flatMap((v, i) => (v === null ? [] : [i]));
          return <g key={k}>
            {chart.type === 'area' && idx.length > 1 && <path d={`M${x(idx[0])} ${base}${idx.map((i) => `L${x(i)} ${y(s.values[i]!)}`).join('')}L${x(idx.at(-1)!)} ${base}Z`} fill={color} opacity={0.16} />}
            <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {s.values.map((v, i) => v !== null && (labels.length <= 24 || hover === i) && <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 4.5 : 2.5} fill={color} />)}
          </g>;
        })}
      </svg>
      {hover !== null && hover < labels.length && (
        <div className="tip" style={{ left: Math.max(4, Math.min(x(hover) + 10, W - 150)), top: T }}>
          <b>{labels[hover]}</b>
          {series.map((s, k) => s.values[hover] !== null && <span key={k}><i style={{ background: PALETTE[k % PALETTE.length] }} />{s.name}: {plainNumber(+s.values[hover]!.toFixed(2))}</span>)}
        </div>
      )}
      {legend && <ul className="legend">{series.map((s, k) => <li key={k}><i style={{ background: PALETTE[k % PALETTE.length] }} />{s.name}</li>)}</ul>}
    </div>
  );
}

export function Spark({ values, w, h }: { values: number[]; w: number; h: number }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values), hi = Math.max(...values), pad = 4;
  const pts = values.map((v, i) => [pad + (i / (values.length - 1)) * (w - pad * 2 - 3), pad + (1 - (hi === lo ? 0.5 : (v - lo) / (hi - lo))) * (h - pad * 2)]);
  return (
    <svg width={w} height={h} aria-hidden="true">
      <polyline points={pts.map((p) => p.join()).join(' ')} fill="none" stroke="#7a1f3d" strokeWidth={1.6} strokeLinejoin="round" />
      <circle cx={pts.at(-1)![0]} cy={pts.at(-1)![1]} r={2.2} fill="#d9902f" />
    </svg>
  );
}

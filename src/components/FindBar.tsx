import { useEffect, useMemo, useState } from 'react';
import type { Op, Sheet } from '../../shared/types.ts';
import { unkey } from '../../shared/address.ts';
import type { Engine } from '../../shared/formula/engine.ts';
import { showCell } from '../lib/commands.ts';
import { Icon } from './Icon.tsx';

interface Props { sheet: Sheet; engine: Engine; version: number; onFound: (k: string | null) => void; onOps: (ops: Op[]) => void; onClose: () => void }

export function FindBar({ sheet, engine, version, onFound, onOps, onClose }: Props) {
  const [find, setFind] = useState(''), [swap, setSwap] = useState(''), [at, setAt] = useState(0);
  const hits = useMemo(() => {
    const q = find.toLowerCase();
    if (!q) return [];
    return Object.keys(sheet.cells).map(unkey)
      .filter(([r, c]) => showCell(sheet, engine, r, c).toLowerCase().includes(q) || sheet.cells[`${r},${c}`].v?.toLowerCase().includes(q))
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }, [find, sheet, engine, version]);
  const i = hits.length ? at % hits.length : 0, hit = hits[i]?.join() ?? null;
  useEffect(() => { onFound(hit); return () => onFound(null); }, [hit]);
  const go = (d: number) => { if (hits.length) setAt((i + d + hits.length) % hits.length); };
  const replaceAll = () => {
    const re = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    const cells = hits.flatMap(([r, c]) => {
      const v = sheet.cells[`${r},${c}`].v!, next = v.replace(re, () => swap);
      return next === v ? [] : [[r, c, { v: next || null }] as [number, number, { v: string | null }]];
    });
    if (cells.length) onOps([{ t: 'set', s: sheet.id, cells }]);
  };
  return (
    <div className="find" role="search" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <input autoFocus placeholder="Find" aria-label="Find" value={find} onChange={(e) => { setFind(e.target.value); setAt(0); }} onKeyDown={(e) => { if (e.key === 'Enter') go(e.shiftKey ? -1 : 1); }} />
      <span>{find && (hits.length ? `${i + 1} of ${hits.length}` : 'None')}</span>
      <input placeholder="Replace with" aria-label="Replace with" value={swap} onChange={(e) => setSwap(e.target.value)} />
      <button disabled={!hits.length} onClick={replaceAll}>Replace all</button>
      <button aria-label="Close find" onClick={onClose}><Icon name="close" size={16} /></button>
    </div>
  );
}

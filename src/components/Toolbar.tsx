import { useEffect, useRef, useState } from 'react';
import type { Format, NumberFormat } from '../../shared/types.ts';
import { Icon, type IconName } from './Icon.tsx';
import { MenuButton } from './Menu.tsx';

const SWATCHES = [
  '#1f1a1c', '#5b4a46', '#8a7f81', '#c9c1be', '#efeae7', '#ffffff',
  '#7a1f3d', '#b3261e', '#c2610c', '#a17a00', '#2e7d32', '#1f6f8b', '#3949ab', '#7b3fa0',
  '#f4e9ec', '#fbe3e0', '#fdebd8', '#fbf3cf', '#e2f1e2', '#dff0f4', '#e4e8f8', '#f0e5f6',
];

function ColorButton({ icon, label, value, onPick }: { icon: IconName; label: string; value?: string; onPick: (c: string | undefined) => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setAt(null); };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [at]);
  const pick = (c?: string) => { setAt(null); onPick(c); };
  return (
    <div ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') setAt(null); }}>
      <button title={label} aria-label={label} aria-expanded={!!at} className="color" style={{ '--c': value ?? 'transparent' } as React.CSSProperties}
        onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { left: Math.min(b.left, innerWidth - 236), top: b.bottom + 4 }); }}><Icon name={icon} /></button>
      {at && <div className="menu swatches" style={at}>
        {SWATCHES.map((c) => <button key={c} aria-label={c} title={c} className={c === value ? 'on' : ''} style={{ background: c }} onClick={() => pick(c)} />)}
        <button className="none" onClick={() => pick()}>No colour</button>
      </div>}
    </div>
  );
}

const FORMATS: [NumberFormat, string][] = [['auto', 'Automatic'], ['number', 'Number'], ['rupee', 'Rupees ₹'], ['currency', 'Dollars $'], ['percent', 'Percent'], ['date', 'Date'], ['text', 'Plain text']];

interface Props {
  f: Format;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFormat: (change: Partial<Format>) => void;
  onClear: () => void;
  onFunction: (name: string) => void;
  onChart: () => void;
  onFind: () => void;
}

export function Toolbar({ f, onFormat, ...p }: Props) {
  const btn = (icon: IconName, label: string, run: () => void, on = false, disabled = false) => (
    <button key={label} title={label} aria-label={label} aria-pressed={on} className={on ? 'on' : ''} disabled={disabled} onClick={run}><Icon name={icon} /></button>
  );
  const flag = (k: 'b' | 'i' | 'u' | 's', icon: IconName, label: string) => btn(icon, label, () => onFormat({ [k]: f[k] ? undefined : 1 }), !!f[k]);
  const align = (a: 'left' | 'center' | 'right') => btn(a, `Align ${a}`, () => onFormat({ align: f.align === a ? undefined : a }), f.align === a);
  const places = (d: number) => onFormat({ dp: Math.max(0, Math.min(10, (f.dp ?? (f.num && f.num !== 'auto' ? 2 : 0)) + d)) });
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      {btn('undo', 'Undo (Ctrl+Z)', p.onUndo, false, !p.canUndo)}
      {btn('redo', 'Redo (Ctrl+Y)', p.onRedo, false, !p.canRedo)}
      <hr />
      <select aria-label="Number format" value={f.num ?? 'auto'} onChange={(e) => onFormat({ num: e.target.value === 'auto' ? undefined : e.target.value as NumberFormat, dp: undefined })}>
        {FORMATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <button className="wordy" title="Fewer decimals" aria-label="Fewer decimals" onClick={() => places(-1)}>.0</button>
      <button className="wordy" title="More decimals" aria-label="More decimals" onClick={() => places(1)}>.00</button>
      <hr />
      {flag('b', 'bold', 'Bold (Ctrl+B)')}{flag('i', 'italic', 'Italic (Ctrl+I)')}{flag('u', 'underline', 'Underline (Ctrl+U)')}{flag('s', 'strike', 'Strikethrough')}
      <ColorButton icon="text" label="Text colour" value={f.color} onPick={(color) => onFormat({ color })} />
      <ColorButton icon="fill" label="Fill colour" value={f.bg} onPick={(bg) => onFormat({ bg })} />
      <hr />
      {align('left')}{align('center')}{align('right')}
      {btn('clear', 'Clear formatting', p.onClear)}
      <hr />
      <MenuButton label="Insert a function" items={() => ['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN'].map((n) => ({ label: n, run: () => p.onFunction(n) }))}><Icon name="sum" /></MenuButton>
      {btn('chart', 'Insert chart', p.onChart)}
      {btn('search', 'Find and replace (Ctrl+F)', p.onFind)}
    </div>
  );
}

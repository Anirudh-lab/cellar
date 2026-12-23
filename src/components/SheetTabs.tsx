import { useState } from 'react';
import type { Doc, Op } from '../../shared/types.ts';
import { newSheet, uniqueName } from '../../shared/ops.ts';
import { shortId } from '../lib/backend.ts';
import { Icon } from './Icon.tsx';
import { MenuList } from './Menu.tsx';

interface Props { doc: Doc; current: string; onPick: (id: string) => void; onOps: (ops: Op[]) => void; children: React.ReactNode }

export function SheetTabs({ doc, current, onPick, onOps, children }: Props) {
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const add = () => {
    const s = newSheet(shortId(), uniqueName(doc, `Sheet${doc.sheets.length + 1}`));
    onOps([{ t: 'addSheet', sheet: s, at: doc.sheets.length }]);
    onPick(s.id);
  };
  const copy = (id: string) => {
    const at = doc.sheets.findIndex((s) => s.id === id), src = doc.sheets[at];
    const s = { ...structuredClone(src), id: shortId(), name: uniqueName(doc, `${src.name} copy`.slice(0, 50)) };
    onOps([{ t: 'addSheet', sheet: s, at: at + 1 }]);
    onPick(s.id);
  };
  const rename = (id: string, name: string) => {
    setNaming(null);
    name = name.trim().slice(0, 60);
    if (name && name !== doc.sheets.find((s) => s.id === id)?.name) onOps([{ t: 'renameSheet', s: id, name }]);
  };
  return (
    <footer className="tabs">
      <button aria-label="Add sheet" title="Add sheet" className="icon" onClick={add}><Icon name="plus" size={16} /></button>
      <div className="tab-list" role="tablist">
        {doc.sheets.map((s) => naming === s.id
          ? <input key={s.id} autoFocus defaultValue={s.name} aria-label="Sheet name" onFocus={(e) => e.target.select()} onBlur={(e) => rename(s.id, e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setNaming(null); }} />
          : (
            <div key={s.id} className={`tab ${s.id === current ? 'on' : ''}`} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: s.id }); }}>
              <button role="tab" aria-selected={s.id === current} onClick={() => onPick(s.id)} onDoubleClick={() => setNaming(s.id)}>{s.name}</button>
              {s.id === current && <button className="more" aria-label={`Options for ${s.name}`} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ x: b.left, y: b.top - 124, id: s.id }); }}><Icon name="down" size={14} /></button>}
            </div>
          ))}
      </div>
      {children}
      {menu && <MenuList x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { label: 'Rename', run: () => setNaming(menu.id) },
        { label: 'Duplicate', run: () => copy(menu.id) },
        'line',
        { label: 'Delete', danger: true, disabled: doc.sheets.length === 1, run: () => onOps([{ t: 'delSheet', s: menu.id }]) },
      ]} />}
    </footer>
  );
}

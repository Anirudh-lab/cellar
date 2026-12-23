import { useEffect, useRef, useState } from 'react';
import { CATALOG } from '../../shared/formula/functions.ts';
import { Icon } from './Icon.tsx';

const KEYS = [
  ['Edit a cell', 'Enter or F2'], ['Move', 'Arrows, Tab, Enter'], ['Jump to the edge of the data', 'Ctrl + arrows'], ['Extend the selection', 'Shift + arrows'],
  ['Undo, redo', 'Ctrl+Z, Ctrl+Y'], ['Fill down', 'Ctrl+D'], ['Find and replace', 'Ctrl+F'], ['New line in a cell', 'Alt+Enter'],
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal(); }, []);
  const list = CATALOG.filter((f) => `${f.name} ${f.about}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <dialog ref={ref} className="help" onClose={onClose} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === ref.current) ref.current!.close(); }}>
      <div>
        <button className="close" aria-label="Close" onClick={() => ref.current!.close()}><Icon name="close" /></button>
        <h2>Shortcuts</h2>
        <dl>{KEYS.map(([what, how]) => <div key={what}><dt>{what}</dt><dd>{how}</dd></div>)}</dl>
        <h2>Functions</h2>
        <input placeholder={`Search ${CATALOG.length} functions`} aria-label="Search functions" value={q} onChange={(e) => setQ(e.target.value)} />
        <ul>{list.map((f) => <li key={f.name}><code><b>{f.name}</b>({f.sig})</code><span>{f.about}</span></li>)}</ul>
      </div>
    </dialog>
  );
}

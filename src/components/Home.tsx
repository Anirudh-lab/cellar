import { useEffect, useState } from 'react';
import { createDoc, detectMode, forget, recents, type Mode, type NewDoc } from '../lib/backend.ts';
import { blank, TEMPLATES } from '../lib/templates.ts';
import { Icon, Logo } from './Icon.tsx';

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000), f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  return m < 1 ? 'just now' : m < 60 ? f.format(-m, 'minute') : m < 1440 ? f.format(-Math.round(m / 60), 'hour') : f.format(-Math.round(m / 1440), 'day');
};

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const [list, setList] = useState(recents);
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { document.title = 'Cellar'; detectMode().then(setMode); }, []);
  const start = async (make: () => NewDoc) => {
    setBusy(true); setProblem('');
    try { onOpen(await createDoc(make())); } catch (e) { setProblem((e as Error).message); setBusy(false); }
  };
  return (
    <div className="home">
      <header><Logo size={34} /><span>Cellar</span></header>
      <section className="hero">
        <h1>Spreadsheets you<br />can work on together.</h1>
        <p>{mode === 'local' ? 'Files are kept in this browser. No account needed.' : 'Send a link and edit the same cells at the same time. No account needed.'}</p>
      </section>
      <section className="starts" aria-label="Start a spreadsheet">
        <button disabled={busy} onClick={() => start(blank)} className="start blank"><i><Icon name="plus" size={30} /></i><b>Blank</b><span>Start from nothing</span></button>
        {TEMPLATES.map((t) => <button key={t.id} disabled={busy} onClick={() => start(t.make)} className="start"><i><Thumb kind={t.id} /></i><b>{t.name}</b><span>{t.about}</span></button>)}
      </section>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <section className="recent">
        <h2>Recent</h2>
        {list.length === 0 ? <p>Spreadsheets you open will be listed here.</p> : (
          <ul>{list.map((d) => (
            <li key={d.id}>
              <button onClick={() => onOpen(d.id)}><Logo size={20} /><b>{d.title}</b><time>{ago(d.at)}</time></button>
              <button className="icon" aria-label={d.id.startsWith('local-') ? `Delete ${d.title}` : `Remove ${d.title} from this list`} title={d.id.startsWith('local-') ? 'Delete' : 'Remove from this list'}
                onClick={() => { if (d.id.startsWith('local-') && !confirm(`Delete “${d.title}”? This can’t be undone.`)) return; forget(d.id); setList(recents()); }}><Icon name="trash" size={16} /></button>
            </li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}

function Thumb({ kind }: { kind: string }) {
  const lines = <path d="M0 14H120M0 28H120M0 42H120M0 56H120M0 70H120M30 0V84M60 0V84M90 0V84" stroke="#e8e0dc" />;
  return (
    <svg viewBox="0 0 120 84" aria-hidden="true">
      <rect width="120" height="84" fill="#fff" />{lines}<rect width="120" height="14" fill="#4a1528" />
      {kind === 'sales' && <><rect x="26" y="30" width="86" height="46" fill="#fff" stroke="#d8cdc8" />{[14, 22, 18, 30, 26, 36].map((h, i) => <rect key={i} x={33 + i * 13} y={72 - h} width="8" height={h} fill={i % 2 ? '#d9902f' : '#7a1f3d'} />)}</>}
      {kind === 'budget' && <><rect x="52" y="26" width="60" height="50" fill="#fff" stroke="#d8cdc8" /><circle cx="82" cy="51" r="14" fill="none" stroke="#7a1f3d" strokeWidth="9" /><circle cx="82" cy="51" r="14" fill="none" stroke="#d9902f" strokeWidth="9" strokeDasharray="30 100" /><circle cx="82" cy="51" r="14" fill="none" stroke="#2f7f79" strokeWidth="9" strokeDasharray="16 100" strokeDashoffset="-30" /></>}
      {kind === 'loan' && <><rect y="14" width="30" height="42" fill="#fbf0d9" /><rect x="40" y="26" width="72" height="50" fill="#fff" stroke="#d8cdc8" /><path d="M46 32C70 36 96 50 106 70H46Z" fill="#7a1f3d" opacity=".2" /><path d="M46 32C70 36 96 50 106 70" fill="none" stroke="#7a1f3d" strokeWidth="2" /></>}
    </svg>
  );
}

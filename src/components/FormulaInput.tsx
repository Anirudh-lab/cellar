import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CATALOG } from '../../shared/formula/functions.ts';

/** Shown first, because they are what people usually mean. */
const COMMON = ['SUM', 'AVERAGE', 'COUNT', 'IF', 'MAX', 'MIN', 'VLOOKUP', 'ROUND', 'TODAY', 'IFERROR', 'COUNTIF', 'SUMIF'];
const rank = (n: string) => { const i = COMMON.indexOf(n); return i < 0 ? COMMON.length : i; };

export type Leave = 'stay' | 'down' | 'up' | 'right' | 'left';
interface Props {
  value: string;
  caret: number;
  active: boolean;
  className: string;
  label: string;
  style?: React.CSSProperties;
  onChange: (text: string, caret: number) => void;
  onCaret: (caret: number) => void;
  onCommit: (go: Leave) => void;
  onCancel: () => void;
  onFocus?: () => void;
  /** In a cell, arrow keys commit when editing began by typing. */
  arrows?: boolean;
}

/** Finds the function whose brackets the caret is inside, and which argument it's on. */
function enclosing(text: string, caret: number): { name: string; arg: number } | null {
  const stack: { name: string; arg: number }[] = [];
  let quoted = false;
  for (let i = 1; i < caret; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '(') stack.push({ name: /[A-Za-z_][\w.]*$/.exec(text.slice(1, i))?.[0].toUpperCase() ?? '', arg: 0 });
    else if (ch === ')') stack.pop();
    else if (ch === ',' && stack.length) stack[stack.length - 1].arg++;
  }
  return stack.at(-1) ?? null;
}

/** Text box for cell content, with function suggestions and argument hints. */
export function FormulaInput(p: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [pick, setPick] = useState(0);
  const [hidden, setHidden] = useState('');
  const formula = p.active && p.value[0] === '=';
  const before = p.value.slice(0, p.caret);
  const word = formula && (before.match(/"/g)?.length ?? 0) % 2 === 0 ? /(?:^=|[-+*/^&=<>(,\s])([A-Za-z][A-Za-z.]*)$/.exec(before)?.[1].toUpperCase() ?? '' : '';
  const options = useMemo(() => (word ? CATALOG.filter((f) => f.name.startsWith(word)).sort((a, b) => +(b.name === word) - +(a.name === word) || rank(a.name) - rank(b.name)).slice(0, 7) : []), [word]);
  const open = options.length > 0 && hidden !== word;
  const call = formula && !open ? enclosing(p.value, p.caret) : null;
  const help = call && CATALOG.find((f) => f.name === call.name);

  useLayoutEffect(() => {
    const el = ref.current!;
    if (!p.active) return;
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    if (el.selectionStart !== p.caret || el.selectionEnd === el.selectionStart) el.setSelectionRange(p.caret, p.caret);
  }, [p.active, p.caret, p.value]);

  const accept = (name: string) => {
    const head = before.slice(0, before.length - word.length) + name;
    const next = `${head}(${p.value.slice(p.caret).replace(/^\(/, '')}`;
    p.onChange(next, head.length + 1);
    setPick(0);
  };
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setPick((pick + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && options[pick]?.name !== word)) { e.preventDefault(); accept((options[pick] ?? options[0]).name); return; }
      if (e.key === 'Escape') { e.preventDefault(); setHidden(word); return; }
    }
    if (e.key === 'Enter' && !e.altKey) { e.preventDefault(); p.onCommit(e.shiftKey ? 'up' : 'down'); }
    else if (e.key === 'Enter') { e.preventDefault(); p.onChange(`${before}\n${p.value.slice(p.caret)}`, p.caret + 1); }
    else if (e.key === 'Tab') { e.preventDefault(); p.onCommit(e.shiftKey ? 'left' : 'right'); }
    else if (e.key === 'Escape') { e.preventDefault(); p.onCancel(); }
    else if (p.arrows && p.value[0] !== '=' && e.key.startsWith('Arrow') && !e.shiftKey) {
      e.preventDefault();
      p.onCommit(e.key.slice(5).toLowerCase() as Leave);
    }
  };
  return (
    <div className={p.className} style={p.style}>
      <textarea ref={ref} value={p.value} rows={1} spellCheck={false} autoCapitalize="off" autoComplete="off" aria-label={p.label}
        onChange={(e) => { setPick(0); setHidden(''); p.onChange(e.target.value, e.target.selectionStart); }}
        onSelect={(e) => { const el = e.currentTarget; if (p.active && el.selectionStart === el.selectionEnd) p.onCaret(el.selectionStart); }}
        onFocus={p.onFocus} onKeyDown={key} />
      {open && (
        <ul className="suggest">
          {options.map((o, i) => (
            <li key={o.name} className={i === pick ? 'on' : ''} onPointerDown={(e) => { e.preventDefault(); accept(o.name); }}><b>{o.name}</b><span>{o.about}</span></li>
          ))}
        </ul>
      )}
      {help && <div className="suggest hint"><code>{help.name}({help.sig.split(', ').map((s, i, all) => {
        const on = i === Math.min(call!.arg, all.length - 1);
        return <span key={i}>{i > 0 && ', '}{on ? <b>{s}</b> : s}</span>;
      })})</code><span>{help.about}</span></div>}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Format, Op, Range } from '../../shared/types.ts';
import { addr, key, normalize, parseRange, rangeName } from '../../shared/address.ts';
import { plainNumber } from '../../shared/format.ts';
import { lex, quoteSheet } from '../../shared/formula/lexer.ts';
import { parse } from '../../shared/formula/parser.ts';
import { moveIndex } from '../../shared/formula/rewrite.ts';
import { findSheet, newSheet, uniqueName } from '../../shared/ops.ts';
import { createDoc, remember, setUserName, shortId, userName } from '../lib/backend.ts';
import * as cmd from '../lib/commands.ts';
import { Session } from '../lib/session.ts';
import { FindBar } from './FindBar.tsx';
import { FormulaInput, type Leave } from './FormulaInput.tsx';
import { COL_W, Grid, ROW_H, type Draft, type Mark, type Selection, type Spot } from './Grid.tsx';
import { HelpDialog } from './HelpDialog.tsx';
import { Icon, Logo } from './Icon.tsx';
import { MenuButton, MenuList, type MenuEntry } from './Menu.tsx';
import { SheetTabs } from './SheetTabs.tsx';
import { Toolbar } from './Toolbar.tsx';

const REF_COLORS = ['#1f6f8b', '#c2610c', '#7b3fa0', '#2e7d32', '#b3261e', '#3949ab'];
const HOME: Selection = { anchor: { r: 0, c: 0 }, focus: { r: 0, c: 0 } };
const at = (r: number, c: number): Selection => ({ anchor: { r, c }, focus: { r, c } });
const STEP: Record<Leave, [number, number]> = { stay: [0, 0], down: [1, 0], up: [-1, 0], right: [0, 1], left: [0, -1] };

/** What was last copied here. Lives outside React so it survives switching files. */
let clip: cmd.Clip | null = null;

export function Editor({ id, onHome, onOpen }: { id: string; onHome: () => void; onOpen: (id: string) => void }) {
  const [session] = useState(() => new Session(id));
  const version = useSyncExternalStore(session.subscribe, session.getVersion);
  useEffect(() => { session.open(); return () => session.close(); }, [session]);

  if (session.status === 'missing') {
    return <div className="notice"><Logo size={44} /><h1>This spreadsheet isn’t here</h1><p>The link may be wrong, or the file was kept in another browser.</p><button className="primary" onClick={onHome}>Go to your spreadsheets</button></div>;
  }
  if (!session.replica) return <div className="notice"><Logo size={44} /><p>Opening…</p></div>;
  return <Workbook id={id} session={session} version={version} onHome={onHome} onOpen={onOpen} />;
}

function Workbook({ id, session, version, onHome, onOpen }: { id: string; session: Session; version: number; onHome: () => void; onOpen: (id: string) => void }) {
  const replica = session.replica!, doc = replica.view, engine = replica.engine;
  const [sheetId, setSheetId] = useState(doc.sheets[0].id);
  const sheet = findSheet(doc, sheetId) ?? doc.sheets[0];
  const [rawSel, setRawSel] = useState<Selection>(HOME);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; on: 'cell' | 'row' | 'col' } | null>(null);
  const [chart, setChart] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [toast, setToast] = useState('');
  const [name, setName] = useState(userName);
  const gridRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const places = useRef(new Map<string, Selection>());
  const tabStart = useRef<number | null>(null);
  // Pointer handlers outlive a render, so the draft is also kept in a ref.
  const draftRef = useRef<Draft | null>(null);
  const point = useRef<{ start: number; end: number; anchor: Spot; text: string } | null>(null);

  const setDraft = useCallback((d: Draft | null) => { draftRef.current = d; setDraftState(d); }, []);
  const clamp = (s: Spot): Spot => ({ r: Math.max(0, Math.min(s.r, sheet.rows - 1)), c: Math.max(0, Math.min(s.c, sheet.cols - 1)) });
  const sel: Selection = { anchor: clamp(rawSel.anchor), focus: clamp(rawSel.focus) };
  const range = normalize({ r1: sel.anchor.r, c1: sel.anchor.c, r2: sel.focus.r, c2: sel.focus.c });
  const { r, c } = sel.anchor;
  const cell = sheet.cells[key(r, c)];
  const focusGrid = () => gridRef.current?.focus({ preventScroll: true });
  const select = (s: Selection) => { tabStart.current = null; setRawSel(s); };

  const say = useCallback((t: string) => setToast(t), []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (session.problem) say(session.problem); }, [session.problem, say]);

  /** Runs a command, turning "too large" and similar into a message. */
  const attempt = <T,>(fn: () => T): T | undefined => {
    try { return fn(); } catch (e) { if (e instanceof cmd.CommandError) say(e.message); else throw e; }
  };
  const run = (fn: () => Op[]) => { attempt(() => session.edit(fn())); };

  useEffect(() => { document.title = `${doc.title} · Cellar`; remember(id, doc.title); }, [id, doc.title]);
  useEffect(() => { session.setCursor(sheet.id, range); }, [session, sheet.id, range.r1, range.c1, range.r2, range.c2]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (session.status === 'offline' && session.replica?.pending) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [session]);
  useEffect(focusGrid, []);

  // When someone else adds or removes rows, stay on the same data.
  useEffect(() => {
    replica.onRemote = (ops) => {
      for (const op of ops) {
        if (op.t !== 'ins' && op.t !== 'del') continue;
        const move = (s: Spot): Spot | null => {
          const i = moveIndex(op.axis === 'r' ? s.r : s.c, op.t, op.at, op.n);
          return i === null ? null : op.axis === 'r' ? { r: i, c: s.c } : { r: s.r, c: i };
        };
        const d = draftRef.current;
        if (d?.sheet === op.s) { const m = move(d); setDraft(m && { ...d, ...m }); }
        if (op.s === sheet.id) setRawSel((s) => ({ anchor: move(s.anchor) ?? s.anchor, focus: move(s.focus) ?? s.focus }));
      }
    };
    return () => { replica.onRemote = null; };
  }, [replica, sheet.id, setDraft]);

  const goSheet = (to: string) => {
    if (to === sheet.id) return;
    places.current.set(sheet.id, sel);
    const d = draftRef.current;
    if (d && d.text[0] === '=') setDraft({ ...d, where: 'bar' }); else if (d) commit('stay');
    setSheetId(to); setRawSel(places.current.get(to) ?? HOME); setChart(null);
  };

  // Editing

  const edit = (text?: string, where: Draft['where'] = 'cell') => {
    setChart(null); setFound(null);
    const t = text ?? cell?.v ?? '';
    setDraft({ sheet: sheet.id, r, c, text: t, caret: t.length, where, typed: text !== undefined });
  };
  const patchDraft = (d: Partial<Draft>) => { if (draftRef.current) setDraft({ ...draftRef.current, ...d }); };
  const commit = (go: Leave) => {
    const d = draftRef.current;
    if (!d) return;
    let text = d.text;
    if (text[0] === '=' && text.length > 1) {
      // Close any brackets left open, if that is all that's wrong.
      try { parse(text.slice(1)); } catch { for (let i = 1; i <= 8; i++) { try { parse(text.slice(1) + ')'.repeat(i)); text += ')'.repeat(i); break; } catch { /* try one more */ } } }
    }
    const target = findSheet(doc, d.sheet);
    setDraft(null); point.current = null;
    if (target && (target.cells[key(d.r, d.c)]?.v ?? '') !== text) session.edit([{ t: 'set', s: d.sheet, cells: [[d.r, d.c, { v: text || null }]] }]);
    if (d.sheet !== sheet.id) setSheetId(d.sheet);
    if (go !== 'stay') leave(d, go);
    focusGrid();
  };
  /** Tab moves along a row; Enter then returns to the column where that began. */
  const leave = (from: Spot, go: Leave) => {
    const [dr, dc] = STEP[go];
    let col = from.c + dc;
    if (go === 'right') tabStart.current ??= from.c;
    else { if (go === 'down' && tabStart.current !== null) col = tabStart.current; tabStart.current = null; }
    const s = clamp({ r: from.r + dr, c: col });
    setRawSel(at(s.r, s.c));
  };
  const cancel = () => { const d = draftRef.current; setDraft(null); point.current = null; if (d && d.sheet !== sheet.id) setSheetId(d.sheet); focusGrid(); };

  /** While a formula is open, clicking a cell writes its address. */
  const onPoint = (s: Spot, extend: boolean): boolean => {
    const d = draftRef.current;
    if (!d || d.text[0] !== '=') return false;
    let p = point.current;
    const again = p && p.text === d.text && p.end === d.caret;
    if (!again) {
      if (!/[=(,+\-*/^&<>:]\s*$/.test(d.text.slice(0, d.caret))) return false;
      p = { start: d.caret, end: d.caret, anchor: s, text: d.text };
    } else if (!extend) p = { ...p!, anchor: s };
    const g = normalize({ r1: p!.anchor.r, c1: p!.anchor.c, r2: s.r, c2: s.c });
    const ref = (d.sheet !== sheet.id ? `${quoteSheet(sheet.name)}!` : '') + rangeName(g);
    const text = d.text.slice(0, p!.start) + ref + d.text.slice(p!.end), end = p!.start + ref.length;
    point.current = { ...p!, end, text };
    setDraft({ ...d, text, caret: end });
    return true;
  };

  const marks: Mark[] = useMemo(() => {
    if (!draft || draft.text[0] !== '=') return [];
    const out: Mark[] = [];
    try {
      const tk = lex(draft.text.slice(1));
      for (let i = 0; i < tk.length; i++) {
        const a = tk[i];
        if (a.t !== 'ref') continue;
        const next = tk[i + 1], b = tk[i + 2];
        const g = next?.t === 'op' && next.v === ':' && b?.t === 'ref' ? (i += 2, normalize({ r1: a.r, c1: a.c, r2: b.r, c2: b.c })) : { r1: a.r, c1: a.c, r2: a.r, c2: a.c };
        const on = a.sheet === null ? draft.sheet === sheet.id : a.sheet.toLowerCase() === sheet.name.toLowerCase();
        if (on && g.r1 < sheet.rows && g.c1 < sheet.cols) out.push({ range: g, color: REF_COLORS[out.length % REF_COLORS.length] });
      }
    } catch { /* half-typed formula */ }
    return out;
  }, [draft, sheet]);

  // Commands

  const format = (change: Partial<Format>) => { run(() => cmd.format(sheet, range, change)); focusGrid(); };
  const insert = (axis: 'r' | 'c', after: boolean) => {
    const lo = axis === 'r' ? range.r1 : range.c1, hi = axis === 'r' ? range.r2 : range.c2;
    session.edit([{ t: 'ins', s: sheet.id, axis, at: after ? hi + 1 : lo, n: hi - lo + 1 }]);
  };
  const remove = (axis: 'r' | 'c') => {
    const lo = axis === 'r' ? range.r1 : range.c1, n = (axis === 'r' ? range.r2 : range.c2) - lo + 1;
    if (n >= (axis === 'r' ? sheet.rows : sheet.cols)) return say(`A sheet needs at least one ${axis === 'r' ? 'row' : 'column'}.`);
    session.edit([{ t: 'del', s: sheet.id, axis, at: lo, n }]);
    setRawSel(at(axis === 'r' ? lo : r, axis === 'c' ? lo : c));
  };
  const sort = (dir: 1 | -1) => {
    const single = range.r1 === range.r2 || range.r2 - range.r1 + 1 === sheet.rows;
    const used = cmd.usedRange(sheet);
    if (!used) return;
    let g = single ? cmd.region(sheet, { r1: r, c1: c, r2: r, c2: c }) : { ...range, r2: Math.min(range.r2, used.r2) };
    // Leave a heading in place: text above a column that is otherwise not text.
    const type = (row: number) => typeof engine.get(sheet.id, row, c);
    if (single && g.r2 > g.r1 && (sheet.cells[key(g.r1, c)]?.f?.b || (type(g.r1) === 'string' && type(g.r1 + 1) !== 'string'))) g = { ...g, r1: g.r1 + 1 };
    run(() => cmd.sort(sheet, engine, g, c, dir));
  };
  const addFunction = (fn: string) => {
    const many = range.r2 > range.r1 || range.c2 > range.c1;
    if (many) {
      // Total under a selection of numbers.
      const down = range.r2 > range.r1;
      if (down ? range.r2 + 1 >= sheet.rows : range.c2 + 1 >= sheet.cols) return;
      const cells: [number, number, { v: string }][] = [];
      if (down) for (let i = range.c1; i <= range.c2; i++) cells.push([range.r2 + 1, i, { v: `=${fn}(${rangeName({ ...range, c1: i, c2: i })})` }]);
      else cells.push([range.r1, range.c2 + 1, { v: `=${fn}(${rangeName(range)})` }]);
      session.edit([{ t: 'set', s: sheet.id, cells }]);
      return focusGrid();
    }
    // Otherwise suggest the run of numbers directly above.
    let top = r;
    while (top > 0 && typeof engine.get(sheet.id, top - 1, c) === 'number') top--;
    edit(`=${fn}(${top < r ? rangeName({ r1: top, c1: c, r2: r - 1, c2: c }) : ''}`);
  };
  const addChart = () => {
    const g = range.r1 === range.r2 && range.c1 === range.c2 ? cmd.region(sheet, range) : range;
    const el = gridRef.current!, cid = shortId();
    let x = 24;
    for (let i = 0; i <= Math.min(g.c2, sheet.cols - 1); i++) x += sheet.widths[i] ?? COL_W;
    const w = Math.min(480, Math.max(280, el.clientWidth - 90));
    if (x + w > el.scrollLeft + el.clientWidth - 60) x = Math.max(12, el.scrollLeft + el.clientWidth - w - 70);
    session.edit([{ t: 'chart', s: sheet.id, id: cid, chart: { id: cid, type: 'column', title: 'Chart', range: g, x: Math.round(x), y: Math.max(12, Math.round(Math.max(g.r1 * ROW_H, el.scrollTop + 12))), w, h: 290 } }]);
    setChart(cid);
  };
  const doCopy = (cut: boolean) => attempt(() => (clip = cmd.copy(sheet, engine, range, cut)));
  const doPaste = (text: string) => {
    // Clipboards normalise line ends, so compare without them.
    const ours = clip && clip.text.replace(/\r/g, '') === text.replace(/\r/g, '');
    if (!ours && !text) return;
    const out = attempt(() => (ours ? cmd.paste(sheet, range, clip!) : cmd.pasteText(sheet, range, text)));
    if (!out) return;
    session.edit(out.ops);
    if (ours && clip!.cut) clip = null;
    setRawSel({ anchor: { r: out.range.r1, c: out.range.c1 }, focus: { r: out.range.r2, c: out.range.c2 } });
  };
  const menuPaste = async () => { try { doPaste(await navigator.clipboard.readText()); } catch { if (clip) doPaste(clip.text); else say('Press Ctrl+V to paste.'); } focusGrid(); };
  const menuCopy = async (cut: boolean) => { const k = doCopy(cut); if (k) await navigator.clipboard?.writeText(k.text).catch(() => {}); focusGrid(); };

  useEffect(() => {
    const onGrid = () => document.activeElement === gridRef.current && !draftRef.current;
    const copy = (e: ClipboardEvent) => {
      if (!onGrid()) return;
      const k = doCopy(e.type === 'cut');
      if (k) { e.clipboardData?.setData('text/plain', k.text); e.preventDefault(); }
    };
    const paste = (e: ClipboardEvent) => { if (onGrid()) { e.preventDefault(); doPaste(e.clipboardData?.getData('text/plain') ?? ''); } };
    addEventListener('copy', copy); addEventListener('cut', copy); addEventListener('paste', paste);
    return () => { removeEventListener('copy', copy); removeEventListener('cut', copy); removeEventListener('paste', paste); };
  });

  const share = async () => {
    if (session.status === 'local') return say('This file lives only in your browser. Run the Cellar server to share files.');
    try { await navigator.clipboard.writeText(location.href); say('Link copied. Anyone with it can edit.'); } catch { say(`Share this link: ${location.href}`); }
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`\uFEFF${cmd.toCsv(sheet, engine)}`], { type: 'text/csv' }));
    a.download = `${doc.title} - ${sheet.name}.csv`.replace(/[\\/:*?"<>|]/g, '_');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importCsv = async (file: File) => {
    const text = await file.text();
    attempt(() => {
      const s = newSheet(shortId(), uniqueName(doc, file.name.replace(/\.\w+$/, '').trim().slice(0, 50) || 'Imported'));
      const first = text.slice(0, text.indexOf('\n') >>> 0), tab = /\.tsv$/i.test(file.name) || (first.includes('\t') && !first.includes(','));
      const rows = cmd.parseDelimited(text, tab ? '\t' : ',');
      const width = rows.reduce((m, x) => Math.max(m, x.length), 0);
      if (rows.length > 20000 || width > 702 || rows.length * width > 100000) throw new cmd.CommandError('That file is too large. The limit is 100,000 cells.');
      s.rows = Math.max(s.rows, rows.length); s.cols = Math.max(s.cols, width);
      rows.forEach((row, i) => row.forEach((v, j) => { if (v) s.cells[key(i, j)] = { v: v.slice(0, 20000) }; }));
      session.edit([{ t: 'addSheet', sheet: s, at: doc.sheets.length }]);
      goSheet(s.id);
    });
  };
  const duplicate = async () => { try { onOpen(await createDoc({ title: `Copy of ${doc.title}`.slice(0, 200), sheets: doc.sheets })); } catch (e) { say((e as Error).message); } };

  // Keyboard

  const jump = (from: Spot, dr: number, dc: number): Spot => {
    const has = (s: Spot) => !!sheet.cells[key(s.r, s.c)]?.v;
    const inside = (s: Spot) => s.r >= 0 && s.c >= 0 && s.r < sheet.rows && s.c < sheet.cols;
    let s = from, next = { r: s.r + dr, c: s.c + dc };
    if (!inside(next)) return s;
    const run = has(s) && has(next);
    while (inside(next) && (run ? has(next) : !has(s) || s === from)) { s = next; next = { r: s.r + dr, c: s.c + dc }; }
    return s;
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (draft || e.target !== gridRef.current) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const done = (fn: () => void) => { e.preventDefault(); fn(); };
    if (arrows[e.key]) return done(() => {
      const [dr, dc] = arrows[e.key], from = e.shiftKey ? sel.focus : sel.anchor;
      const to = clamp(mod ? jump(from, dr, dc) : { r: from.r + dr, c: from.c + dc });
      select(e.shiftKey ? { anchor: sel.anchor, focus: to } : at(to.r, to.c));
      setChart(null);
    });
    if (mod) {
      const f = cell?.f ?? {};
      switch (k) {
        case 'z': return done(() => (e.shiftKey ? session.redo() : session.undo()));
        case 'y': return done(() => session.redo());
        case 'b': case 'i': case 'u': return done(() => format({ [k]: f[k] ? undefined : 1 }));
        case 'a': return done(() => select({ anchor: { r: 0, c: 0 }, focus: { r: sheet.rows - 1, c: sheet.cols - 1 } }));
        case 'f': case 'h': return done(() => setFinding(true));
        case 'd': return done(() => { if (range.r2 > range.r1) run(() => cmd.fill(sheet, { ...range, r2: range.r1 }, range)); });
        case 'home': return done(() => select(HOME));
        case '/': return done(() => setHelp(true));
      }
      return;
    }
    const page = Math.max(1, Math.floor(gridRef.current!.clientHeight / ROW_H) - 2);
    switch (e.key) {
      case 'Enter': return done(() => (e.shiftKey ? leave(sel.anchor, 'up') : edit()));
      case 'F2': return done(() => edit());
      case 'Tab': return done(() => leave(sel.anchor, e.shiftKey ? 'left' : 'right'));
      case 'Home': return done(() => select(at(r, 0)));
      case 'PageDown': return done(() => { const s = clamp({ r: r + page, c }); select(at(s.r, s.c)); });
      case 'PageUp': return done(() => { const s = clamp({ r: r - page, c }); select(at(s.r, s.c)); });
      case 'Escape': return done(() => { setChart(null); clip = null; });
      case 'Delete': case 'Backspace': return done(() => {
        if (chart) { session.edit([{ t: 'chart', s: sheet.id, id: chart, chart: null }]); setChart(null); } else run(() => cmd.clear(sheet, range));
      });
    }
    if (e.key.length === 1 && !e.altKey) done(() => edit(e.key));
  };

  const stats = useMemo(() => {
    let n = 0, filled = 0, sum = 0, min = Infinity, max = -Infinity;
    if (range.r1 === range.r2 && range.c1 === range.c2) return null;
    for (const k in sheet.cells) {
      const i = k.indexOf(','), y = +k.slice(0, i), x = +k.slice(i + 1);
      if (y < range.r1 || y > range.r2 || x < range.c1 || x > range.c2) continue;
      const v = engine.get(sheet.id, y, x);
      if (v !== null) filled++;
      if (typeof v === 'number') { n++; sum += v; min = Math.min(min, v); max = Math.max(max, v); }
    }
    return { n, filled, sum, min, max };
  }, [sheet, engine, version, range.r1, range.r2, range.c1, range.c2]);

  const many = (one: string, n: number) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
  const context = (): MenuEntry[] => {
    const h = many('row', range.r2 - range.r1 + 1), w = many('column', range.c2 - range.c1 + 1);
    const rows: MenuEntry[] = [{ label: `Insert ${h} above`, run: () => insert('r', false) }, { label: `Insert ${h} below`, run: () => insert('r', true) }, { label: `Delete ${h}`, danger: true, run: () => remove('r') }];
    const cols: MenuEntry[] = [{ label: `Insert ${w} left`, run: () => insert('c', false) }, { label: `Insert ${w} right`, run: () => insert('c', true) }, { label: `Delete ${w}`, danger: true, run: () => remove('c') }];
    const sorts: MenuEntry[] = [{ label: 'Sort A to Z', run: () => sort(1) }, { label: 'Sort Z to A', run: () => sort(-1) }];
    return [
      { label: 'Cut', hint: 'Ctrl+X', run: () => menuCopy(true) }, { label: 'Copy', hint: 'Ctrl+C', run: () => menuCopy(false) }, { label: 'Paste', hint: 'Ctrl+V', run: menuPaste }, 'line',
      ...(menu?.on === 'row' ? rows : menu?.on === 'col' ? [...cols, 'line' as const, ...sorts] : [...rows, 'line' as const, ...cols, 'line' as const, ...sorts, 'line' as const, { label: 'Insert chart', run: addChart }]),
    ];
  };

  const others = session.peers.filter((p) => p.id !== session.you);
  const status = session.status === 'local' ? 'Saved in this browser' : session.status === 'offline' ? 'Offline. Keep this tab open' : replica.pending ? 'Saving…' : 'Saved';
  const barText = draft ? draft.text : cell?.v ?? '';

  return (
    <div className="editor" onKeyDown={onKey}>
      <header className="top">
        <button className="logo" aria-label="All spreadsheets" title="All spreadsheets" onClick={onHome}><Logo /></button>
        <div className="names">
          <input className="title" key={doc.title} defaultValue={doc.title} aria-label="Spreadsheet name" maxLength={200}
            onBlur={(e) => { const t = e.target.value.trim(); if (!t) e.target.value = doc.title; else if (t !== doc.title) session.edit([{ t: 'title', title: t }]); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); focusGrid(); } }} />
          <span className={`status ${session.status}`} role="status">{status}</span>
        </div>
        <MenuButton label="File" className="quiet" items={() => [
          { label: 'Import CSV as a sheet', run: () => fileRef.current!.click() },
          { label: 'Download this sheet as CSV', run: download },
          { label: 'Make a copy', run: duplicate }, 'line',
          { label: 'Change your name', run: () => { const n = prompt('Your name, as others see it', name)?.trim().slice(0, 30); if (n) { setName(n); setUserName(n); session.rename(n); } } },
          { label: 'Shortcuts and functions', hint: 'Ctrl+/', run: () => setHelp(true) },
        ]}>File</MenuButton>
        <input ref={fileRef} type="file" accept=".csv,.tsv,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importCsv(f); }} />
        <div className="people">
          {others.slice(0, 5).map((p) => <button key={p.id} className="avatar" style={{ background: p.color }} title={`Go to ${p.name}`} aria-label={`Go to ${p.name}`}
            onClick={() => { if (findSheet(doc, p.sheet)) goSheet(p.sheet); if (p.range) setRawSel(at(p.range.r1, p.range.c1)); }}>{p.name.replace(/^Guest /, '')[0]?.toUpperCase()}</button>)}
          {others.length > 5 && <span className="avatar extra">+{others.length - 5}</span>}
        </div>
        <button className="primary share" onClick={share}><Icon name="link" size={16} /><span>Share</span></button>
      </header>
      <Toolbar f={cell?.f ?? {}} canUndo={replica.canUndo} canRedo={replica.canRedo} onUndo={() => session.undo()} onRedo={() => session.redo()} onFormat={format}
        onClear={() => { run(() => cmd.clear(sheet, range, 'f')); focusGrid(); }} onFunction={addFunction} onChart={addChart} onFind={() => setFinding(true)} />
      <div className="formula-row">
        <NameBox value={draft ? addr(draft.r, draft.c) : rangeName(range)} onGo={(t) => {
          const g = parseRange(t);
          if (!g || g.r1 >= sheet.rows || g.c1 >= sheet.cols) say(`“${t}” isn’t a cell on this sheet.`); else select({ anchor: { r: g.r1, c: g.c1 }, focus: { r: g.r2, c: g.c2 } });
          focusGrid();
        }} />
        <FormulaInput className="bar-input" label="Cell content" value={barText} caret={draft?.caret ?? 0} active={draft?.where === 'bar'}
          onFocus={() => { if (!draftRef.current) edit(undefined, 'bar'); else if (draftRef.current.where !== 'bar') patchDraft({ where: 'bar' }); }}
          onChange={(text, caret) => patchDraft({ text, caret })} onCaret={(caret) => patchDraft({ caret })} onCommit={commit} onCancel={cancel} />
      </div>
      <main>
        {finding && <FindBar sheet={sheet} engine={engine} version={version} onOps={(ops) => session.edit(ops)}
          onFound={(k) => { setFound(k); if (k) { const [y, x] = k.split(',').map(Number); setRawSel(at(y, x)); } }} onClose={() => { setFinding(false); focusGrid(); }} />}
        <Grid key={sheet.id} sheet={sheet} engine={engine} version={version} sel={sel} draft={draft} marks={marks} found={found} chart={chart} gridRef={gridRef}
          peers={others.filter((p) => p.sheet === sheet.id)} onSelect={select} onPoint={onPoint} onEdit={() => edit()} onDraft={patchDraft} onCommit={commit} onCancel={cancel}
          onFill={(to: Range) => { run(() => cmd.fill(sheet, range, to)); setRawSel({ anchor: { r: to.r1, c: to.c1 }, focus: { r: to.r2, c: to.c2 } }); }}
          onOps={(ops) => session.edit(ops)} onMenu={(x, y, on) => setMenu({ x, y, on })} onChart={setChart} />
      </main>
      <SheetTabs doc={doc} current={sheet.id} onPick={goSheet} onOps={(ops) => session.edit(ops)}>
        <div className="stats">{stats && stats.filled > 0 && (stats.n
          ? <><span>Sum <b>{plainNumber(stats.sum)}</b></span><span>Average <b>{plainNumber(+(stats.sum / stats.n).toPrecision(8))}</b></span><span className="wide">Min <b>{plainNumber(stats.min)}</b></span><span className="wide">Max <b>{plainNumber(stats.max)}</b></span><span>Count <b>{stats.filled}</b></span></>
          : <span>Count <b>{stats.filled}</b></span>)}</div>
      </SheetTabs>
      {menu && <MenuList x={menu.x} y={menu.y} items={context()} onClose={() => { setMenu(null); focusGrid(); }} />}
      {help && <HelpDialog onClose={() => { setHelp(false); focusGrid(); }} />}
      {toast && <div className="toast" role="alert">{toast}</div>}
    </div>
  );
}

function NameBox({ value, onGo }: { value: string; onGo: (t: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  return <input className="name-box" aria-label="Go to cell" value={text ?? value} onFocus={(e) => { setText(value); e.target.select(); }} onBlur={() => setText(null)}
    onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { onGo(text ?? value); } else if (e.key === 'Escape') e.currentTarget.blur(); }} />;
}

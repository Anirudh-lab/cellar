import type { Cell, CellPatch, Format, Op, Range, Sheet } from '../../shared/types.ts';
import { isError, isSpark } from '../../shared/types.ts';
import { contains, key, MAX_COLS, MAX_ROWS } from '../../shared/address.ts';
import { display, isoDate, parseInput } from '../../shared/format.ts';
import { shiftFormula } from '../../shared/formula/rewrite.ts';
import { compare } from '../../shared/formula/functions.ts';
import type { Engine } from '../../shared/formula/engine.ts';
import { MAX_CELLS } from '../../shared/validate.ts';

/** Pure functions that turn something the user did into document operations. */

type Entry = [r: number, c: number, patch: CellPatch];
const size = (g: Range) => (g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1);
export class CommandError extends Error {}

function set(s: string, cells: Entry[]): Op[] {
  if (cells.length > MAX_CELLS) throw new CommandError('That selection is too large. Try a smaller one.');
  return cells.length ? [{ t: 'set', s, cells }] : [];
}
function* walk(g: Range): Generator<[number, number]> {
  for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) yield [r, c];
}

export const showCell = (sheet: Sheet, engine: Engine, r: number, c: number) =>
  display(engine.get(sheet.id, r, c), sheet.cells[key(r, c)]?.f, engine.hint(sheet.id, r, c));

export function clear(sheet: Sheet, g: Range, what: 'v' | 'f' = 'v'): Op[] {
  const cells: Entry[] = [];
  for (const [r, c] of walk(g)) if (sheet.cells[key(r, c)]?.[what]) cells.push([r, c, { [what]: null }]);
  return set(sheet.id, cells);
}

/** `undefined` in `change` removes that property. */
export function format(sheet: Sheet, g: Range, change: Partial<Format>): Op[] {
  if (size(g) > MAX_CELLS) throw new CommandError('That selection is too large. Try a smaller one.');
  const cells: Entry[] = [];
  for (const [r, c] of walk(g)) {
    const f: Format = { ...sheet.cells[key(r, c)]?.f, ...change };
    for (const k of Object.keys(f) as (keyof Format)[]) if (f[k] === undefined) delete f[k];
    cells.push([r, c, { f: Object.keys(f).length ? f : null }]);
  }
  return set(sheet.id, cells);
}

export interface Clip { from: Range; sheet: string; cut: boolean; cells: (Cell | null)[][]; text: string }

export function copy(sheet: Sheet, engine: Engine, g: Range, cut: boolean): Clip {
  if (size(g) > MAX_CELLS) throw new CommandError('That selection is too large. Try a smaller one.');
  const cells: (Cell | null)[][] = [], lines: string[] = [];
  for (let r = g.r1; r <= g.r2; r++) {
    const row: (Cell | null)[] = [], out: string[] = [];
    for (let c = g.c1; c <= g.c2; c++) {
      row.push(sheet.cells[key(r, c)] ?? null);
      const t = showCell(sheet, engine, r, c);
      out.push(/[\t\n"]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t);
    }
    cells.push(row); lines.push(out.join('\t'));
  }
  return { from: g, sheet: sheet.id, cut, cells, text: lines.join('\n') };
}

/** Adds rows or columns when a paste would run off the edge. */
function grow(sheet: Sheet, rows: number, cols: number): Op[] {
  if (rows > MAX_ROWS || cols > MAX_COLS) throw new CommandError(`A sheet can hold ${MAX_ROWS.toLocaleString()} rows and ${MAX_COLS} columns.`);
  const ops: Op[] = [];
  if (rows > sheet.rows) ops.push({ t: 'ins', s: sheet.id, axis: 'r', at: sheet.rows, n: rows - sheet.rows });
  if (cols > sheet.cols) ops.push({ t: 'ins', s: sheet.id, axis: 'c', at: sheet.cols, n: cols - sheet.cols });
  return ops;
}

/** Pastes a copied block, repeating it when the selection is a multiple of its size. */
export function paste(sheet: Sheet, to: Range, clip: Clip, valuesOnly: string[][] | null = null): { ops: Op[]; range: Range } {
  const h = clip.cells.length, w = clip.cells[0].length;
  const th = to.r2 - to.r1 + 1, tw = to.c2 - to.c1 + 1;
  const repeat = !clip.cut && th % h === 0 && tw % w === 0;
  const range: Range = { r1: to.r1, c1: to.c1, r2: to.r1 + (repeat ? th : h) - 1, c2: to.c1 + (repeat ? tw : w) - 1 };
  if (size(range) > MAX_CELLS) throw new CommandError('That paste is too large.');
  const cells: Entry[] = [];
  for (const [r, c] of walk(range)) {
    const i = (r - range.r1) % h, j = (c - range.c1) % w, src = clip.cells[i][j];
    if (valuesOnly) { cells.push([r, c, { v: valuesOnly[i][j] || null }]); continue; }
    let v = src?.v ?? null;
    if (v && !clip.cut) v = shiftFormula(v, r - clip.from.r1 - i, c - clip.from.c1 - j);
    cells.push([r, c, { v, f: src?.f ?? null }]);
  }
  const ops: Op[] = grow(sheet, range.r2 + 1, range.c2 + 1);
  if (clip.cut) {
    const gone: Entry[] = [];
    for (const [r, c] of walk(clip.from)) {
      if (clip.cells[r - clip.from.r1][c - clip.from.c1] && !(clip.sheet === sheet.id && contains(range, r, c))) gone.push([r, c, { v: null, f: null }]);
    }
    ops.push(...set(clip.sheet, gone));
  }
  return { ops: [...ops, ...set(sheet.id, cells)], range };
}

export function pasteText(sheet: Sheet, to: Range, text: string): { ops: Op[]; range: Range } {
  const rows = parseDelimited(text, '\t');
  const w = Math.max(...rows.map((r) => r.length));
  const range = { r1: to.r1, c1: to.c1, r2: to.r1 + rows.length - 1, c2: to.c1 + w - 1 };
  // One value pasted over many cells fills them all.
  const fill = rows.length === 1 && w === 1;
  const target = fill ? to : range;
  if (size(target) > MAX_CELLS) throw new CommandError('That paste is too large.');
  const cells: Entry[] = [];
  for (const [r, c] of walk(target)) cells.push([r, c, { v: (fill ? rows[0][0] : rows[r - to.r1][c - to.c1]) || null }]);
  return { ops: [...grow(sheet, target.r2 + 1, target.c2 + 1), ...set(sheet.id, cells)], range: target };
}

/** Continues a pattern: 1,2 -> 3,4; dates by a day; "Week 1" -> "Week 2"; formulas shift. */
function continuePattern(src: (Cell | undefined)[], i: number, dr: number, dc: number): Cell | undefined {
  const n = src.length, at = ((i % n) + n) % n, base = src[at], laps = Math.floor(i / n);
  const raw = base?.v;
  if (!raw) return base;
  if (raw[0] === '=') return { ...base, v: shiftFormula(raw, dr * laps * n, dc * laps * n) };
  const parsed = src.map((c) => parseInput(c?.v ?? ''));
  const nums = parsed.map((p) => p.v);
  if (nums.every((v): v is number => typeof v === 'number')) {
    const date = parsed.every((p) => p.num === 'date');
    if (n === 1) return date ? { ...base, v: isoDate(nums[0] + i) } : base;
    const step = nums[1] - nums[0];
    if (parsed.every((p) => !p.num || p.num === 'date') && nums.every((v, k) => k === 0 || Math.abs(v - nums[k - 1] - step) < 1e-9)) {
      const v = +(nums[0] + step * i).toPrecision(12);
      return { ...base, v: date ? isoDate(v) : String(v) };
    }
    return base;
  }
  const m = /^(.*\D)(\d{1,9})$/.exec(raw);
  if (m && typeof parseInput(raw).v === 'string') {
    const steps = n === 1 ? i : laps * n, v = +m[2] + steps;
    if (v >= 0) return { ...base, v: m[1] + String(v).padStart(m[2].length, '0') };
  }
  return base;
}

/** The fill handle: extends `src` to cover `dst`, along one axis. */
export function fill(sheet: Sheet, src: Range, dst: Range): Op[] {
  if (size(dst) > MAX_CELLS) throw new CommandError('That fill is too large.');
  const down = dst.r1 !== src.r1 || dst.r2 !== src.r2;
  const cells: Entry[] = [];
  const read = (r: number, c: number) => sheet.cells[key(r, c)];
  for (const [r, c] of walk(dst)) {
    if (contains(src, r, c)) continue;
    const line: (Cell | undefined)[] = [];
    if (down) for (let i = src.r1; i <= src.r2; i++) line.push(read(i, c)); else for (let i = src.c1; i <= src.c2; i++) line.push(read(r, i));
    const cell = continuePattern(line, down ? r - src.r1 : c - src.c1, +down, +!down);
    cells.push([r, c, { v: cell?.v ?? null, f: cell?.f ?? null }]);
  }
  return set(sheet.id, cells);
}

/** Sorts whole rows of a block by one column. Blanks always go last. */
export function sort(sheet: Sheet, engine: Engine, g: Range, col: number, dir: 1 | -1): Op[] {
  const rows = Array.from({ length: g.r2 - g.r1 + 1 }, (_, i) => g.r1 + i);
  const val = (r: number) => { const v = engine.get(sheet.id, r, col); return isError(v) || isSpark(v) ? null : v; };
  const order = rows.toSorted((a, b) => {
    const x = val(a), y = val(b);
    if (x === null || y === null) return +(x === null) - +(y === null) || a - b;
    return compare(x, y) * dir || a - b;
  });
  const cells: Entry[] = [];
  order.forEach((from, i) => {
    const to = g.r1 + i;
    if (from === to) return;
    for (let c = g.c1; c <= g.c2; c++) {
      const cell = sheet.cells[key(from, c)];
      if (!cell && !sheet.cells[key(to, c)]) continue;
      cells.push([to, c, { v: cell?.v ? shiftFormula(cell.v, to - from, 0) : null, f: cell?.f ?? null }]);
    }
  });
  return set(sheet.id, cells);
}

/** The filled area of a sheet, or null when it is empty. */
export function usedRange(sheet: Sheet): Range | null {
  let r2 = -1, c2 = -1;
  for (const k in sheet.cells) {
    if (!sheet.cells[k].v) continue;
    const i = k.indexOf(',');
    r2 = Math.max(r2, +k.slice(0, i)); c2 = Math.max(c2, +k.slice(i + 1));
  }
  return r2 < 0 ? null : { r1: 0, c1: 0, r2, c2 };
}

/** Grows a selection to the block of filled cells around it, as sort and charts need. */
export function region(sheet: Sheet, g: Range): Range {
  const has = (r1: number, c1: number, r2: number, c2: number) => {
    if (r1 < 0 || c1 < 0) return false;
    for (const [r, c] of walk({ r1, c1, r2, c2 })) if (sheet.cells[key(r, c)]?.v) return true;
    return false;
  };
  const o = { ...g };
  for (let more = true; more;) {
    more = false;
    if (has(o.r1 - 1, o.c1, o.r1 - 1, o.c2)) { o.r1--; more = true; }
    if (o.r2 + 1 < sheet.rows && has(o.r2 + 1, o.c1, o.r2 + 1, o.c2)) { o.r2++; more = true; }
    if (has(o.r1, o.c1 - 1, o.r2, o.c1 - 1)) { o.c1--; more = true; }
    if (o.c2 + 1 < sheet.cols && has(o.r1, o.c2 + 1, o.r2, o.c2 + 1)) { o.c2++; more = true; }
  }
  return o;
}

export function parseDelimited(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length || !rows.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function toCsv(sheet: Sheet, engine: Engine): string {
  const g = usedRange(sheet);
  if (!g) return '';
  const lines: string[] = [];
  for (let r = 0; r <= g.r2; r++) {
    const row: string[] = [];
    for (let c = 0; c <= g.c2; c++) { const t = showCell(sheet, engine, r, c); row.push(/[",\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t); }
    lines.push(row.join(','));
  }
  return lines.join('\r\n');
}

import type { Axis, Cell, CellPatch, Doc, Op, Sheet } from './types.ts';
import { key, MAX_COLS, MAX_ROWS, unkey } from './address.ts';
import { moveIndex, moveRange, renameSheetInFormula, restructureFormula } from './formula/rewrite.ts';

export const DEFAULT_ROWS = 200;
export const DEFAULT_COLS = 26;

export const findSheet = (doc: Doc, id: string) => doc.sheets.find((s) => s.id === id);
export const newSheet = (id: string, name: string): Sheet => ({ id, name, rows: DEFAULT_ROWS, cols: DEFAULT_COLS, cells: {}, widths: {}, charts: [] });

/** Structural operations move cells, so computed values must be rebuilt. */
export const isStructural = (op: Op) => op.t !== 'set' && op.t !== 'width' && op.t !== 'chart' && op.t !== 'title';

function patch(sheet: Sheet, r: number, c: number, p: CellPatch) {
  const k = key(r, c), cell: Cell = { ...sheet.cells[k] };
  if (p.v !== undefined) { if (p.v) cell.v = p.v; else delete cell.v; }
  if (p.f !== undefined) { if (p.f && Object.keys(p.f).length) cell.f = p.f; else delete cell.f; }
  if (cell.v === undefined && cell.f === undefined) delete sheet.cells[k];
  else sheet.cells[k] = cell;
}

function restructure(doc: Doc, sheet: Sheet, kind: 'ins' | 'del', axis: Axis, at: number, n: number) {
  const cells: Record<string, Cell> = {};
  for (const [k, cell] of Object.entries(sheet.cells)) {
    const [r, c] = unkey(k);
    const i = moveIndex(axis === 'r' ? r : c, kind, at, n);
    if (i !== null) cells[axis === 'r' ? key(i, c) : key(r, i)] = cell;
  }
  sheet.cells = cells;
  if (axis === 'c') {
    const widths: Record<string, number> = {};
    for (const [c, w] of Object.entries(sheet.widths)) { const i = moveIndex(+c, kind, at, n); if (i !== null) widths[i] = w; }
    sheet.widths = widths;
  }
  const d = kind === 'ins' ? n : -n;
  if (axis === 'r') sheet.rows += d; else sheet.cols += d;
  sheet.charts = sheet.charts.flatMap((ch) => {
    const range = moveRange(ch.range, kind, axis, at, n);
    return range ? [{ ...ch, range }] : [];
  });
  mapFormulas(doc, (raw, own) => restructureFormula(raw, own.name, sheet.name, kind, axis, at, n));
}

function mapFormulas(doc: Doc, fn: (raw: string, own: Sheet) => string) {
  for (const s of doc.sheets) for (const [k, cell] of Object.entries(s.cells)) {
    if (cell.v?.[0] !== '=') continue;
    const v = fn(cell.v, s);
    if (v !== cell.v) s.cells[k] = { ...cell, v };
  }
}

/** Sheet names must be unique, because formulas refer to them by name. */
export function uniqueName(doc: Doc, wanted: string, except?: string): string {
  const taken = new Set(doc.sheets.filter((s) => s.id !== except).map((s) => s.name.toLowerCase()));
  let name = wanted;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${wanted} ${i}`;
  return name;
}

/**
 * Applies one operation in place. It must be deterministic and must never
 * throw: every client and the server run it on the same sequence and have to
 * end up with the same document. Operations that no longer make sense
 * (say, their sheet is gone) do nothing.
 */
export function applyOp(doc: Doc, op: Op): void {
  if (op.t === 'title') { doc.title = op.title; return; }
  if (op.t === 'addSheet') {
    if (findSheet(doc, op.sheet.id)) return;
    const sheet = structuredClone(op.sheet);
    sheet.name = uniqueName(doc, sheet.name);
    doc.sheets.splice(Math.min(op.at, doc.sheets.length), 0, sheet);
    return;
  }
  const sheet = findSheet(doc, op.s);
  if (!sheet) return;
  switch (op.t) {
    case 'set':
      for (const [r, c, p] of op.cells) if (r < sheet.rows && c < sheet.cols) patch(sheet, r, c, p);
      return;
    case 'ins': {
      const size = op.axis === 'r' ? sheet.rows : sheet.cols;
      if (op.at > size || size + op.n > (op.axis === 'r' ? MAX_ROWS : MAX_COLS)) return;
      return restructure(doc, sheet, 'ins', op.axis, op.at, op.n);
    }
    case 'del': {
      const size = op.axis === 'r' ? sheet.rows : sheet.cols;
      const n = Math.min(op.n, size - op.at);
      if (n <= 0 || n >= size) return;
      return restructure(doc, sheet, 'del', op.axis, op.at, n);
    }
    case 'width':
      if (op.c >= sheet.cols) return;
      if (op.w === null) delete sheet.widths[op.c]; else sheet.widths[op.c] = op.w;
      return;
    case 'chart': {
      const i = sheet.charts.findIndex((c) => c.id === op.id);
      const list = sheet.charts.slice();
      if (i < 0) { if (op.chart) list.push(op.chart); } else if (op.chart) list[i] = op.chart; else list.splice(i, 1);
      sheet.charts = list;
      return;
    }
    case 'delSheet':
      if (doc.sheets.length === 1) return;
      doc.sheets = doc.sheets.filter((s) => s !== sheet);
      mapFormulas(doc, (raw) => renameSheetInFormula(raw, sheet.name, null));
      return;
    case 'renameSheet': {
      const from = sheet.name;
      sheet.name = uniqueName(doc, op.name, sheet.id);
      mapFormulas(doc, (raw) => renameSheetInFormula(raw, from, sheet.name));
    }
  }
}

/**
 * Rewrites `op` so it means the same thing after `over` has been applied.
 * Only row/column inserts and deletes move things. Two edits to the same cell
 * need no transform: the one the server orders last wins, for everyone.
 */
export function transform(op: Op, over: Op): Op | null {
  if (over.t !== 'ins' && over.t !== 'del') return op;
  if (!('s' in op) || op.s !== over.s) return op;
  const { axis, at, n, t: kind } = over;
  switch (op.t) {
    case 'set': {
      const cells: typeof op.cells = [];
      for (const [r, c, p] of op.cells) {
        const i = moveIndex(axis === 'r' ? r : c, kind, at, n);
        if (i !== null) cells.push(axis === 'r' ? [i, c, p] : [r, i, p]);
      }
      return cells.length ? { ...op, cells } : null;
    }
    case 'width': {
      if (axis === 'r') return op;
      const c = moveIndex(op.c, kind, at, n);
      return c === null ? null : { ...op, c };
    }
    case 'chart': {
      if (!op.chart) return op;
      const range = moveRange(op.chart.range, kind, axis, at, n);
      return range && { ...op, chart: { ...op.chart, range } };
    }
    case 'ins':
      if (op.axis !== axis) return op;
      if (kind === 'ins') return op.at >= at ? { ...op, at: op.at + n } : op;
      return op.at <= at ? op : { ...op, at: Math.max(at, op.at - n) };
    case 'del': {
      if (op.axis !== axis) return op;
      if (kind === 'ins') {
        if (op.at >= at) return { ...op, at: op.at + n };
        // Rows added inside the block being deleted go with it.
        return at < op.at + op.n ? { ...op, n: op.n + n } : op;
      }
      const start = Math.max(op.at, at), end = Math.min(op.at + op.n, at + n);
      const left = op.n - Math.max(0, end - start);
      return left <= 0 ? null : { ...op, n: left, at: op.at <= at ? op.at : Math.max(at, op.at - n) };
    }
    default: return op;
  }
}

/** Transforms two concurrent lists past each other. */
export function transformLists(a: Op[], b: Op[]): [Op[], Op[]] {
  let left = a;
  const right: Op[] = [];
  for (const over of b) {
    let y: Op | null = over;
    const next: Op[] = [];
    for (const x of left) {
      const moved = y ? transform(x, y) : x;
      y = y && transform(y, x);
      if (moved) next.push(moved);
    }
    left = next;
    if (y) right.push(y);
  }
  return [left, right];
}

/** Operations that undo `op`, worked out against the document before it runs. */
export function invert(before: Doc, op: Op): Op[] {
  if (op.t === 'title') return [{ t: 'title', title: before.title }];
  if (op.t === 'addSheet') return [{ t: 'delSheet', s: op.sheet.id }];
  const sheet = findSheet(before, op.s);
  if (!sheet) return [];
  switch (op.t) {
    case 'set':
      return [{
        ...op,
        cells: op.cells.map(([r, c, p]) => {
          const old = sheet.cells[key(r, c)], back: CellPatch = {};
          if (p.v !== undefined) back.v = old?.v ?? null;
          if (p.f !== undefined) back.f = old?.f ?? null;
          return [r, c, back];
        }),
      }];
    case 'width': return [{ ...op, w: sheet.widths[op.c] ?? null }];
    case 'chart': return [{ ...op, chart: sheet.charts.find((c) => c.id === op.id) ?? null }];
    case 'renameSheet': return [{ ...op, name: sheet.name }];
    case 'ins': return [{ ...op, t: 'del' }];
    case 'del': case 'delSheet': {
      const undo: Op[] = op.t === 'del'
        ? [{ ...op, t: 'ins' }]
        : [{ t: 'addSheet', sheet: structuredClone(sheet), at: before.sheets.indexOf(sheet) }];
      // Deleting loses cells and turns references into #REF!. Replay
      // delete + restore on a copy and patch back whatever still differs.
      const copy = structuredClone(before);
      applyOp(copy, op);
      for (const u of undo) applyOp(copy, u);
      for (const s of before.sheets) {
        const now = findSheet(copy, s.id)!;
        const cells: [number, number, CellPatch][] = [];
        for (const k of new Set([...Object.keys(s.cells), ...Object.keys(now.cells)])) {
          const a = s.cells[k], b = now.cells[k];
          if (a?.v === b?.v && JSON.stringify(a?.f) === JSON.stringify(b?.f)) continue;
          cells.push([...unkey(k), { v: a?.v ?? null, f: a?.f ?? null }]);
        }
        if (cells.length) undo.push({ t: 'set', s: s.id, cells });
        for (const c in s.widths) if (now.widths[c] !== s.widths[c]) undo.push({ t: 'width', s: s.id, c: +c, w: s.widths[c] });
        for (const ch of s.charts) {
          const b = now.charts.find((x) => x.id === ch.id);
          if (JSON.stringify(b) !== JSON.stringify(ch)) undo.push({ t: 'chart', s: s.id, id: ch.id, chart: ch });
        }
      }
      return undo;
    }
  }
}

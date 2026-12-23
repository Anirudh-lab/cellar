import type { Chart, Format, Op, Sheet } from './types.ts';
import { MAX_COLS, MAX_ROWS } from './address.ts';

export const MAX_TEXT = 20000;
export const MAX_CELLS = 100000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
const id = (v: unknown) => typeof v === 'string' && /^[\w-]{1,40}$/.test(v);
const colour = (v: unknown) => v === undefined || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v));
const only = (o: object, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));

function format(v: unknown): v is Format {
  return isObj(v) && only(v, ['b', 'i', 's', 'u', 'color', 'bg', 'align', 'num', 'dp'])
    && [v.b, v.i, v.s, v.u].every((x) => x === undefined || x === 1)
    && colour(v.color) && colour(v.bg)
    && [undefined, 'left', 'center', 'right'].includes(v.align as string)
    && [undefined, 'auto', 'plain', 'number', 'currency', 'rupee', 'percent', 'date', 'text'].includes(v.num as string)
    && (v.dp === undefined || int(v.dp, 0, 10));
}
function range(v: unknown) {
  return isObj(v) && int(v.r1, 0, MAX_ROWS) && int(v.c1, 0, MAX_COLS) && int(v.r2, v.r1 as number, MAX_ROWS) && int(v.c2, v.c1 as number, MAX_COLS);
}
function chart(v: unknown): v is Chart {
  return isObj(v) && id(v.id) && ['column', 'line', 'area', 'pie'].includes(v.type as string) && text(v.title, 200) && range(v.range)
    && int(v.x, 0, 1e6) && int(v.y, 0, 1e6) && int(v.w, 100, 4000) && int(v.h, 100, 4000);
}
const sheetName = (v: unknown) => text(v, 60) && (v as string).trim() !== '';
function sheet(v: unknown): v is Sheet {
  if (!isObj(v) || !only(v, ['id', 'name', 'rows', 'cols', 'cells', 'widths', 'charts'])) return false;
  if (!id(v.id) || !sheetName(v.name) || !int(v.rows, 1, MAX_ROWS) || !int(v.cols, 1, MAX_COLS)) return false;
  if (!isObj(v.cells) || !isObj(v.widths) || !Array.isArray(v.charts) || v.charts.length > 50) return false;
  const cells = Object.entries(v.cells);
  return cells.length <= MAX_CELLS
    && cells.every(([k, c]) => /^\d{1,5},\d{1,3}$/.test(k) && isObj(c) && only(c, ['v', 'f']) && (c.v === undefined || text(c.v, MAX_TEXT)) && (c.f === undefined || format(c.f)))
    && Object.entries(v.widths).every(([k, w]) => /^\d{1,3}$/.test(k) && int(w, 30, 1000))
    && v.charts.every(chart);
}

function valid(o: unknown): boolean {
  if (!isObj(o)) return false;
  if (o.t === 'title') return text(o.title, 200);
  if (o.t === 'addSheet') return sheet(o.sheet) && int(o.at, 0, 1000);
  if (!id(o.s)) return false;
  switch (o.t) {
    case 'set':
      return Array.isArray(o.cells) && o.cells.length <= MAX_CELLS && o.cells.every((x) =>
        Array.isArray(x) && x.length === 3 && int(x[0], 0, MAX_ROWS - 1) && int(x[1], 0, MAX_COLS - 1) && isObj(x[2]) && only(x[2], ['v', 'f'])
        && (x[2].v === undefined || x[2].v === null || text(x[2].v, MAX_TEXT))
        && (x[2].f === undefined || x[2].f === null || format(x[2].f)));
    case 'ins': case 'del': return (o.axis === 'r' || o.axis === 'c') && int(o.at, 0, MAX_ROWS) && int(o.n, 1, MAX_ROWS);
    case 'width': return int(o.c, 0, MAX_COLS - 1) && (o.w === null || int(o.w, 30, 1000));
    case 'chart': return id(o.id) && (o.chart === null || (chart(o.chart) && o.chart.id === o.id));
    case 'delSheet': return true;
    case 'renameSheet': return sheetName(o.name);
    default: return false;
  }
}

/** Nothing from the network reaches a document without passing this. */
export const validOps = (v: unknown): v is Op[] => Array.isArray(v) && v.length > 0 && v.length <= 1000 && v.every(valid);

export function validDoc(v: unknown): v is { title: string; sheets: Sheet[] } {
  return isObj(v) && text(v.title, 200) && Array.isArray(v.sheets) && v.sheets.length > 0 && v.sheets.length <= 100
    && v.sheets.every(sheet) && new Set(v.sheets.map((s) => (s as Sheet).id)).size === v.sheets.length;
}

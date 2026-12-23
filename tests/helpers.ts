import type { Doc, Op, Value } from '../shared/types.ts';
import { isError } from '../shared/types.ts';
import { key, parseRange } from '../shared/address.ts';
import { newSheet } from '../shared/ops.ts';
import { Engine } from '../shared/formula/engine.ts';

export function makeDoc(cells: Record<string, string>, more: Record<string, Record<string, string>> = {}): Doc {
  const build = (id: string, name: string, src: Record<string, string>) => {
    const s = newSheet(id, name);
    for (const [a, v] of Object.entries(src)) { const g = parseRange(a)!; s.cells[key(g.r1, g.c1)] = { v }; }
    return s;
  };
  return { id: 'd', title: 't', sheets: [build('s1', 'Sheet1', cells), ...Object.entries(more).map(([n, c], i) => build(`s${i + 2}`, n, c))] };
}
export function read(e: Engine, a: string, sheet = 's1'): unknown {
  const g = parseRange(a)!, v: Value = e.get(sheet, g.r1, g.c1);
  return isError(v) ? v.error : v;
}
export const calc = (formula: string, cells: Record<string, string> = {}) => read(new Engine(makeDoc({ ...cells, Z99: formula })), 'Z99');
export const put = (a: string, v: string | null): Op => { const g = parseRange(a)!; return { t: 'set', s: 's1', cells: [[g.r1, g.c1, { v }]] }; };
export const raw = (d: Doc, a: string, s = 0) => { const g = parseRange(a)!; return d.sheets[s].cells[key(g.r1, g.c1)]?.v; };

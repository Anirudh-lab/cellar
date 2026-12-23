import { colIndex, colName, MAX_COLS, MAX_ROWS } from '../address.ts';
import type { ErrorCode } from '../types.ts';

export interface RefToken {
  t: 'ref'; start: number; end: number;
  /** Sheet name when written as `Sheet!A1`. */
  sheet: string | null;
  r: number; c: number; absR: boolean; absC: boolean;
}
export type Token =
  | RefToken
  | { t: 'num'; start: number; end: number; v: number }
  | { t: 'str'; start: number; end: number; v: string }
  | { t: 'name'; start: number; end: number; v: string }
  | { t: 'err'; start: number; end: number; v: ErrorCode }
  | { t: 'op'; start: number; end: number; v: string };

export class FormulaSyntaxError extends Error {}

const SPACE = /\s+/y;
const NUM = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const STR = /"((?:[^"]|"")*)"/y;
const ERR = /#(?:DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|CIRC!|ERROR!)/y;
const SHEET = /(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_]*))!/y;
const REF = /(\$?)([A-Za-z]{1,2})(\$?)(\d{1,5})(?![A-Za-z0-9_(])/y;
const NAME = /[A-Za-z_][A-Za-z0-9_.]*/y;
const OP = /<>|<=|>=|[-+*\/^&=<>(),:%]/y;

/**
 * Splits a formula body (without the leading `=`) into tokens that remember
 * where they came from. Keeping offsets lets us rewrite references in place
 * and leave the user's spacing and casing untouched.
 */
export function lex(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const match = (re: RegExp) => { re.lastIndex = i; return re.exec(src); };
  while (i < src.length) {
    const start = i;
    let m = match(SPACE);
    if (m) { i += m[0].length; continue; }
    if ((m = match(STR))) {
      i += m[0].length;
      out.push({ t: 'str', start, end: i, v: m[1].replaceAll('""', '"') });
      continue;
    }
    if ((m = match(ERR))) {
      i += m[0].length;
      out.push({ t: 'err', start, end: i, v: m[0] as ErrorCode });
      continue;
    }
    let sheet: string | null = null;
    if ((m = match(SHEET))) {
      sheet = m[1] !== undefined ? m[1].replaceAll("''", "'") : m[2];
      i += m[0].length;
      const e = match(ERR);
      if (e) { i += e[0].length; out.push({ t: 'err', start, end: i, v: '#REF!' }); continue; }
    }
    if ((m = match(REF))) {
      const c = colIndex(m[2]), r = +m[4] - 1;
      if (r >= 0 && r < MAX_ROWS && c < MAX_COLS) {
        i += m[0].length;
        out.push({ t: 'ref', start, end: i, sheet, r, c, absC: m[1] === '$', absR: m[3] === '$' });
        continue;
      }
    }
    if (sheet !== null) throw new FormulaSyntaxError('Expected a cell after the sheet name');
    if ((m = match(NUM))) { i += m[0].length; out.push({ t: 'num', start, end: i, v: +m[0] }); continue; }
    if ((m = match(NAME))) { i += m[0].length; out.push({ t: 'name', start, end: i, v: m[0].toUpperCase() }); continue; }
    if ((m = match(OP))) { i += m[0].length; out.push({ t: 'op', start, end: i, v: m[0] }); continue; }
    throw new FormulaSyntaxError(`Unexpected "${src[i]}"`);
  }
  return out;
}

export const quoteSheet = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replaceAll("'", "''")}'`);

export function printRef(ref: Pick<RefToken, 'r' | 'c' | 'absR' | 'absC' | 'sheet'>): string {
  return (ref.sheet !== null ? `${quoteSheet(ref.sheet)}!` : '')
    + (ref.absC ? '$' : '') + colName(ref.c) + (ref.absR ? '$' : '') + (ref.r + 1);
}

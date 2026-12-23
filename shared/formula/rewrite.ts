import type { Axis, Range } from '../types.ts';
import { MAX_COLS, MAX_ROWS } from '../address.ts';
import { lex, printRef, type RefToken, type Token } from './lexer.ts';

type Rewrite = (a: RefToken, b: RefToken | null) => string | null;

/** Runs `fn` over each reference or range and splices the results into the text. */
function rewriteRefs(raw: string, fn: Rewrite): string {
  if (raw[0] !== '=') return raw;
  const src = raw.slice(1);
  let tokens: Token[];
  try { tokens = lex(src); } catch { return raw; }
  let out = '=', pos = 0;
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i];
    if (a.t !== 'ref') continue;
    const colon = tokens[i + 1], b = tokens[i + 2];
    const isRange = colon?.t === 'op' && colon.v === ':' && b?.t === 'ref';
    const text = fn(a, isRange ? (b as RefToken) : null);
    const end = isRange ? b!.end : a.end;
    if (text !== null) { out += src.slice(pos, a.start) + text; pos = end; }
    if (isRange) i += 2;
  }
  return out + src.slice(pos);
}

/** Moves relative references, as copy/paste and the fill handle do. */
export function shiftFormula(raw: string, dr: number, dc: number): string {
  const one = (ref: RefToken) => {
    const r = ref.absR ? ref.r : ref.r + dr, c = ref.absC ? ref.c : ref.c + dc;
    return r < 0 || c < 0 || r >= MAX_ROWS || c >= MAX_COLS ? '#REF!' : printRef({ ...ref, r, c });
  };
  return rewriteRefs(raw, (a, b) => {
    if (!b) return one(a);
    const x = one(a), y = one(b);
    return x === '#REF!' || y === '#REF!' ? '#REF!' : `${x}:${y}`;
  });
}

/** Where index `i` ends up after an insert or delete; null if it was deleted. */
export function moveIndex(i: number, kind: 'ins' | 'del', at: number, n: number): number | null {
  if (i < at) return i;
  if (kind === 'ins') return i + n;
  return i < at + n ? null : i - n;
}

/** Same for a span: it grows, shrinks, or disappears when fully deleted. */
export function moveSpan(lo: number, hi: number, kind: 'ins' | 'del', at: number, n: number): [number, number] | null {
  if (kind === 'ins') return [lo >= at ? lo + n : lo, hi >= at ? hi + n : hi];
  const end = at + n;
  const a = lo < at ? lo : lo < end ? at : lo - n;
  const b = hi < at ? hi : hi < end ? at - 1 : hi - n;
  return b < a ? null : [a, b];
}

export function moveRange(g: Range, kind: 'ins' | 'del', axis: Axis, at: number, n: number): Range | null {
  if (axis === 'r') {
    const s = moveSpan(g.r1, g.r2, kind, at, n);
    return s && { ...g, r1: s[0], r2: s[1] };
  }
  const s = moveSpan(g.c1, g.c2, kind, at, n);
  return s && { ...g, c1: s[0], c2: s[1] };
}

/**
 * Keeps a formula pointing at the same data after rows or columns are inserted
 * or deleted in `changedSheet`. `ownSheet` is the sheet the formula lives in.
 */
export function restructureFormula(
  raw: string, ownSheet: string, changedSheet: string, kind: 'ins' | 'del', axis: Axis, at: number, n: number,
): string {
  const changed = changedSheet.toLowerCase();
  return rewriteRefs(raw, (a, b) => {
    if ((a.sheet ?? ownSheet).toLowerCase() !== changed) return null;
    const field = axis === 'r' ? 'r' : 'c';
    if (!b) {
      const i = moveIndex(a[field], kind, at, n);
      return i === null ? '#REF!' : printRef({ ...a, [field]: i });
    }
    const flipped = a[field] > b[field];
    const span = moveSpan(Math.min(a[field], b[field]), Math.max(a[field], b[field]), kind, at, n);
    if (!span) return '#REF!';
    const [x, y] = flipped ? [span[1], span[0]] : span;
    return `${printRef({ ...a, [field]: x })}:${printRef({ ...b, [field]: y })}`;
  });
}

/** `to === null` means the sheet was deleted. */
export function renameSheetInFormula(raw: string, from: string, to: string | null): string {
  const target = from.toLowerCase();
  return rewriteRefs(raw, (a, b) => {
    if (a.sheet?.toLowerCase() !== target) return null;
    if (to === null) return '#REF!';
    return printRef({ ...a, sheet: to }) + (b ? `:${printRef({ ...b, sheet: b.sheet === null ? null : to })}` : '');
  });
}

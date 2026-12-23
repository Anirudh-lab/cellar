import type { ErrorCode, Range } from '../types.ts';
import { normalize } from '../address.ts';
import { FormulaSyntaxError, lex, type Token } from './lexer.ts';

export type Node =
  | { t: 'lit'; v: number | string | boolean | null }
  | { t: 'err'; v: ErrorCode }
  | { t: 'ref'; sheet: string | null; r: number; c: number }
  | { t: 'range'; sheet: string | null; g: Range }
  | { t: 'neg'; a: Node }
  | { t: 'pct'; a: Node }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'call'; name: string; args: Node[] };

const BINDING: Record<string, number> = {
  '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 6,
};
/** Tighter than `^`, so -2^2 is 4, as in other spreadsheets. */
const UNARY = 7;
const MAX_DEPTH = 200;

/** Pratt parser: one loop, with operator precedence kept in a table. */
export function parse(src: string): Node {
  const tokens = lex(src);
  let i = 0, depth = 0;
  const peekOp = () => { const t: Token | undefined = tokens[i]; return t?.t === 'op' ? t.v : null; };
  const expect = (v: string) => { if (peekOp() !== v) throw new FormulaSyntaxError(`Expected "${v}"`); i++; };

  function expr(min: number): Node {
    if (++depth > MAX_DEPTH) throw new FormulaSyntaxError('Formula is nested too deeply');
    let left = prefix();
    for (;;) {
      const op = peekOp();
      if (op === '%') { i++; left = { t: 'pct', a: left }; continue; }
      const p = op === null ? undefined : BINDING[op];
      if (p === undefined || p <= min) break;
      i++;
      left = { t: 'bin', op: op!, a: left, b: expr(p) };
    }
    depth--;
    return left;
  }

  function prefix(): Node {
    const tok = tokens[i++];
    if (!tok) throw new FormulaSyntaxError('Formula ended too early');
    switch (tok.t) {
      case 'num': case 'str': return { t: 'lit', v: tok.v };
      case 'err': return { t: 'err', v: tok.v };
      case 'ref': {
        const next = tokens[i + 1];
        if (peekOp() === ':' && next?.t === 'ref') {
          i += 2;
          return { t: 'range', sheet: tok.sheet, g: normalize({ r1: tok.r, c1: tok.c, r2: next.r, c2: next.c }) };
        }
        return { t: 'ref', sheet: tok.sheet, r: tok.r, c: tok.c };
      }
      case 'name': {
        if (peekOp() !== '(') {
          if (tok.v === 'TRUE' || tok.v === 'FALSE') return { t: 'lit', v: tok.v === 'TRUE' };
          return { t: 'err', v: '#NAME?' };
        }
        i++;
        const args: Node[] = [];
        if (peekOp() !== ')') {
          do {
            // Allow blanks such as IF(A1,,"no").
            const op = peekOp();
            args.push(op === ',' || op === ')' ? { t: 'lit', v: null } : expr(0));
          } while (peekOp() === ',' && ++i);
        }
        expect(')');
        return { t: 'call', name: tok.v, args };
      }
      case 'op':
        if (tok.v === '-') return { t: 'neg', a: expr(UNARY) };
        if (tok.v === '+') return expr(UNARY);
        if (tok.v === '(') { const e = expr(0); expect(')'); return e; }
    }
    throw new FormulaSyntaxError(`Unexpected "${src.slice(tok.start, tok.end)}"`);
  }

  const ast = expr(0);
  if (i < tokens.length) throw new FormulaSyntaxError(`Unexpected "${src.slice(tokens[i].start, tokens[i].end)}"`);
  return ast;
}

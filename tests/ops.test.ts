import { describe, expect, it, test } from 'vitest';
import type { Doc, Op } from '../shared/types.ts';
import { applyOp, invert } from '../shared/ops.ts';
import { renameSheetInFormula, restructureFormula, shiftFormula } from '../shared/formula/rewrite.ts';
import { validOps } from '../shared/validate.ts';
import { makeDoc, raw } from './helpers.ts';

describe('formula rewriting', () => {
  test.each([
    ['=A1+$B$2', 1, 1, '=B2+$B$2'], ['=SUM( a1:B2 )', 2, 0, '=SUM( A3:B4 )'], ['=A1', -1, 0, '=#REF!'], ['="A1"&A1', 1, 0, '="A1"&A2'], ['=LOG10', 1, 0, '=LOG10'],
  ])('shift %s', (f, r, c, want) => expect(shiftFormula(f, r, c)).toBe(want));
  const ins = (f: string, at: number, n = 1) => restructureFormula(f, 'S', 'S', 'ins', 'r', at, n);
  const del = (f: string, at: number, n = 1) => restructureFormula(f, 'S', 'S', 'del', 'r', at, n);
  it('grows and shrinks ranges', () => {
    expect(ins('=SUM(A1:A3)', 1)).toBe('=SUM(A1:A4)');
    expect(ins('=SUM(A1:A3)', 3)).toBe('=SUM(A1:A3)');
    expect(ins('=$A$3', 0, 2)).toBe('=$A$5');
    expect(del('=SUM(A1:A3)', 1)).toBe('=SUM(A1:A2)');
    expect(del('=SUM(A2:A3)', 1, 2)).toBe('=SUM(#REF!)');
    expect(del('=A2', 1)).toBe('=#REF!');
    expect(del('=Other!A5', 1)).toBe('=Other!A5');
  });
  it('follows sheet renames', () => {
    expect(renameSheetInFormula('=Old!A1:B2+A1', 'old', "Bob's")).toBe("='Bob''s'!A1:B2+A1");
    expect(renameSheetInFormula('=Old!A1', 'Old', null)).toBe('=#REF!');
  });
});

describe('undo', () => {
  const ops: Op[] = [
    { t: 'del', s: 's1', axis: 'r', at: 1, n: 2 }, { t: 'del', s: 's1', axis: 'c', at: 0, n: 1 }, { t: 'ins', s: 's1', axis: 'r', at: 1, n: 3 },
    { t: 'delSheet', s: 's2' }, { t: 'renameSheet', s: 's2', name: 'New' }, { t: 'set', s: 's1', cells: [[0, 0, { v: null, f: { b: 1 } }]] },
    { t: 'width', s: 's1', c: 0, w: 50 }, { t: 'title', title: 'x' },
  ];
  test.each(ops)('restores the exact document after $t', (op) => {
    const doc: Doc = makeDoc({ A1: '1', A2: '2', A3: '3', B1: '=SUM(A1:A3)', B2: '=A2', B9: '=Two!A1' }, { Two: { A1: '9', B1: '=Sheet1!A2' } });
    doc.sheets[0].widths = { 0: 222 };
    doc.sheets[0].charts = [{ id: 'c', type: 'line', title: '', range: { r1: 1, r2: 2, c1: 0, c2: 0 }, x: 0, y: 0, w: 300, h: 200 }];
    const before = structuredClone(doc), undo = invert(doc, op);
    applyOp(doc, op);
    expect(doc).not.toEqual(before);
    for (const u of undo) applyOp(doc, u);
    expect(doc).toEqual(before);
  });
});

describe('validation', () => {
  it('accepts real operations and refuses bad ones', () => {
    expect(validOps([{ t: 'set', s: 's1', cells: [[0, 0, { v: 'x' }]] }])).toBe(true);
    for (const bad of [
      null, [], [{}], [{ t: 'set', s: 's1', cells: [[-1, 0, {}]] }], [{ t: 'set', s: 's1', cells: [['__proto__', 0, {}]] }],
      [{ t: 'set', s: 's1', cells: [[0, 0, { f: { color: 'url(x)' } }]] }], [{ t: 'ins', s: 's1', axis: 'r', at: 0, n: 1e9 }], [{ t: 'drop' }],
    ]) expect(validOps(bad)).toBe(false);
  });
  it('ignores edits to a sheet that is gone', () => {
    const doc = makeDoc({ A1: '1' });
    applyOp(doc, { t: 'set', s: 'nope', cells: [[0, 0, { v: '2' }]] });
    expect(raw(doc, 'A1')).toBe('1');
  });
});

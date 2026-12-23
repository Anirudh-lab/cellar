import { expect, it } from 'vitest';
import type { Doc, Op } from '../shared/types.ts';
import { Engine } from '../shared/formula/engine.ts';
import { applyOp } from '../shared/ops.ts';
import { parseRange } from '../shared/address.ts';
import { copy, fill, parseDelimited, paste, pasteText, region, sort, toCsv } from '../src/lib/commands.ts';
import { makeDoc, raw } from './helpers.ts';

const run = (d: Doc, ops: Op[]) => ops.forEach((o) => applyOp(d, o));
const g = (a: string) => parseRange(a)!;

it('fills series, labels, dates and formulas', () => {
  const d = makeDoc({ A1: '1', A2: '3', B1: 'Week 1', C1: '2026-12-31', D1: '=A1*2', E1: '7' }), s = d.sheets[0];
  run(d, fill(s, g('A1:A2'), g('A1:A4')));
  run(d, fill(s, g('B1:E1'), g('B1:E3')));
  expect(['A3', 'A4', 'B3', 'C2', 'D3', 'E3'].map((a) => raw(d, a))).toEqual(['5', '7', 'Week 3', '2027-01-01', '=A3*2', '7']);
});
it('fills upwards', () => {
  const d = makeDoc({ A5: '10', A6: '20' });
  run(d, fill(d.sheets[0], g('A5:A6'), g('A3:A6')));
  expect([raw(d, 'A3'), raw(d, 'A4')]).toEqual(['-10', '0']);
});
it('copies with shifted references and moves without', () => {
  const d = makeDoc({ A1: '=B1' }), s = d.sheets[0], e = new Engine(d);
  run(d, paste(s, g('A2:A3'), copy(s, e, g('A1'), false)).ops);
  expect([raw(d, 'A2'), raw(d, 'A3')]).toEqual(['=B2', '=B3']);
  run(d, paste(s, g('C5'), copy(s, e, g('A1'), true)).ops);
  expect([raw(d, 'C5'), raw(d, 'A1')]).toEqual(['=B1', undefined]);
});
it('grows the sheet for a large paste', () => {
  const d = makeDoc({});
  run(d, pasteText(d.sheets[0], g('A200'), 'a\tb\nc\td').ops);
  expect(d.sheets[0].rows).toBe(201);
  expect(raw(d, 'B201')).toBe('d');
});
it('sorts by value and keeps blanks last', () => {
  const d = makeDoc({ A1: 'x', B1: '30', A2: 'y', B2: '=2+3', A3: 'z', A4: 'w', B4: '10' });
  run(d, sort(d.sheets[0], new Engine(d), g('A1:B4'), 1, 1));
  expect(['A1', 'A2', 'A3', 'A4'].map((a) => raw(d, a))).toEqual(['y', 'w', 'x', 'z']);
});
it('finds the block around a cell', () => {
  expect(region(makeDoc({ A1: '1', B1: '2', B2: '3', D9: '4' }).sheets[0], g('A1'))).toEqual(g('A1:B2'));
});
it('reads and writes CSV', () => {
  expect(parseDelimited('a,"b,""c""\nd"\r\n1,\r\n', ',')).toEqual([['a', 'b,"c"\nd'], ['1', '']]);
  const d = makeDoc({ A1: 'a,b', B2: '=1+1' });
  expect(toCsv(d.sheets[0], new Engine(d))).toBe('"a,b",\r\n,2');
});

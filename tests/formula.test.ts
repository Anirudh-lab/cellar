import { describe, expect, it, test } from 'vitest';
import { calc, makeDoc, read } from './helpers.ts';
import { Engine } from '../shared/formula/engine.ts';
import { applyOp } from '../shared/ops.ts';
import { put } from './helpers.ts';
import { wildcard } from '../shared/formula/functions.ts';
import { display, parseInput } from '../shared/format.ts';

const table = { A1: 'Apple', B1: '10', C1: 'red', A2: 'Pear', B2: '20', C2: 'green', A3: 'Apricot', B3: '30', C3: 'red' };

describe('operators', () => {
  test.each([
    ['=1+2*3', 7], ['=(1+2)*3', 9], ['=2^3^2', 64], ['=-2^2', 4], ['=10-4-3', 3], ['=50%*10', 5], ['=2*50%', 1],
    ['="a"&1+1', 'a2'], ['=1/0', '#DIV/0!'], ['="x"+1', '#VALUE!'], ['="5"+1', 6], ['=1<>2', true], ['="A"="a"', true],
    ['=1+', '#ERROR!'], ['=NOPE(1)', '#NAME?'], ['=nope', '#NAME?'], ['="say ""hi"""', 'say "hi"'], ['=A1', 0], ['=1e3', 1000],
  ])('%s', (f, want) => expect(calc(f)).toBe(want));
});

describe('functions', () => {
  test.each([
    ['=SUM(B1:B3,5)', 65], ['=AVERAGE(B1:B3)', 20], ['=MIN(B1:B3)', 10], ['=MAX(B1:B3)', 30], ['=COUNT(A1:B3)', 3], ['=COUNTA(A1:C4)', 9],
    ['=MEDIAN(1,2,3,10)', 2.5], ['=LARGE(B1:B3,2)', 20], ['=RANK(30,B1:B3)', 1], ['=AVERAGE(D1:D3)', '#DIV/0!'],
    ['=SUMIF(C1:C3,"red",B1:B3)', 40], ['=SUMIF(B1:B3,">10")', 50], ['=COUNTIF(A1:A3,"ap*")', 2], ['=COUNTIF(A1:A3,"<>Pear")', 2],
    ['=SUMIFS(B1:B3,C1:C3,"red",B1:B3,">15")', 30], ['=SUMPRODUCT(B1:B3,B1:B3)', 1400],
    ['=VLOOKUP("pear",A1:C3,2,FALSE)', 20], ['=VLOOKUP("fig",A1:C3,2,FALSE)', '#N/A'], ['=VLOOKUP(25,B1:C3,2)', 'green'],
    ['=XLOOKUP("green",C1:C3,A1:A3)', 'Pear'], ['=XLOOKUP("blue",C1:C3,A1:A3,"none")', 'none'],
    ['=INDEX(A1:C3,3,3)', 'red'], ['=MATCH("Pear",A1:A3,0)', 2], ['=INDEX(A1:A3,MATCH(30,B1:B3,0))', 'Apricot'],
    ['=ROUND(1.005,2)', 1.01], ['=ROUND(-2.5)', -3], ['=ROUNDUP(1.2)', 2], ['=MOD(-1,3)', 2], ['=INT(-1.5)', -2], ['=SQRT(-1)', '#NUM!'],
    ['=IF(1>2,1/0,"ok")', 'ok'], ['=IFERROR(1/0,"bad")', 'bad'], ['=IFS(FALSE,1,TRUE,2)', 2], ['=SWITCH(2,1,"a",2,"b","z")', 'b'],
    ['=ISERROR(1/0)', true], ['=ISBLANK(D9)', true], ['=AND(TRUE,1>0)', true], ['=NOT(TRUE)', false],
    ['=LEFT("hello",2)', 'he'], ['=MID("hello",2,3)', 'ell'], ['=PROPER("jane DOE")', 'Jane Doe'], ['=TEXTJOIN("-",TRUE,A1:A3)', 'Apple-Pear-Apricot'],
    ['=SUBSTITUTE("a-b-c","-","+",2)', 'a-b+c'], ['=TEXT(1234.5,"#,##0.00")', '1,234.50'], ['=TEXT(DATE(2026,3,9),"d mmm yyyy")', '9 Mar 2026'],
    ['=YEAR(DATE(2026,12,23))', 2026], ['=DAYS(DATE(2026,3,1),DATE(2026,2,1))', 28], ['=DAY(EDATE(DATE(2026,1,31),1))', 28], ['=DAY(EOMONTH(DATE(2028,2,1),0))', 29],
    ['=ROUND(PMT(0.01,12,-1000),2)', 88.85], ['=ROW(B7)', 7], ['=SUM(1,2', '#ERROR!'], ['=ABS()', '#N/A'],
  ])('%s', (f, want) => expect(calc(f, table)).toBe(want));

  it('matches hostile wildcard patterns quickly', () => {
    const t = performance.now();
    expect(wildcard('*a'.repeat(200) + 'b', 'a'.repeat(5000))).toBe(false);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe('recalculation', () => {
  it('recomputes only what depends on the change', () => {
    const doc = makeDoc({ A1: '1', B1: '=A1*2', C1: '=B1+1', D1: '=SUM(A1:C1)', A5: '7', B5: '=A5' });
    const e = new Engine(doc);
    expect(read(e, 'D1')).toBe(6);
    applyOp(doc, put('A1', '10'));
    e.update([{ sheet: 's1', r: 0, c: 0 }]);
    expect(read(e, 'D1')).toBe(51);
    expect(e.lastRecalc).toBe(3);
  });
  it('reports loops and recovers when they are broken', () => {
    const doc = makeDoc({ A1: '=B1', B1: '=C1', C1: '=A1', D1: '=SUM(D1:D3)' });
    const e = new Engine(doc);
    expect([read(e, 'A1'), read(e, 'D1')]).toEqual(['#CIRC!', '#CIRC!']);
    applyOp(doc, put('C1', '5'));
    e.update([{ sheet: 's1', r: 0, c: 2 }]);
    expect(read(e, 'A1')).toBe(5);
  });
  it('handles a 10,000-cell chain without overflowing the stack', () => {
    const cells: Record<string, string> = { A1: '1' };
    for (let i = 2; i <= 10000; i++) cells[`A${i}`] = `=A${i - 1}+1`;
    const doc = makeDoc(cells);
    doc.sheets[0].rows = 10000;
    expect(read(new Engine(doc), 'A10000')).toBe(10000);
  });
  it('reads other sheets', () => {
    const e = new Engine(makeDoc({ A1: "=SUM('Q1 data'!A1:A2)*Rates!A1", A2: '=Gone!A1' }, { 'Q1 data': { A1: '3', A2: '4' }, Rates: { A1: '10' } }));
    expect(read(e, 'A1')).toBe(70);
    expect(read(e, 'A2')).toBe('#REF!');
  });
});

describe('input and display', () => {
  test.each([['1,200', 1200], ['$5.50', 5.5], ['₹1,20,000', 120000], ['12%', 0.12], ['-3', -3], ['.5', 0.5], ["'007", '007'], ['TRUE', true], ['1.2.3', '1.2.3'], ['2026-02-30', '2026-02-30'], ['.', '.'], ['-', '-']])(
    '%s', (t, want) => expect(parseInput(t).v).toBe(want));
  it('formats values', () => {
    expect(display(0.1 + 0.2)).toBe('0.3');
    expect(display(-1234.5, { num: 'currency' })).toBe('-$1,234.50');
    expect(display(120000, { num: 'rupee', dp: 0 })).toBe('₹1,20,000');
    expect(display(46014, { num: 'date' })).toBe('2025-12-23');
  });
});

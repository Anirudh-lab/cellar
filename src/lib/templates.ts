import type { Chart, Format, Sheet } from '../../shared/types.ts';
import { key, parseRange } from '../../shared/address.ts';
import { newSheet } from '../../shared/ops.ts';
import { shortId, type NewDoc } from './backend.ts';

type Row = (string | number | null)[];
const HEAD: Format = { b: 1, bg: '#4a1528', color: '#ffffff' };
const TITLE: Format = { b: 1, color: '#7a1f3d' };
const TOTAL: Format = { b: 1, bg: '#f4e9ec' };

function build(name: string, rows: Row[], formats: [string, Format][], widths: number[], charts: Omit<Chart, 'id'>[] = []): Sheet {
  const s = newSheet(shortId(), name);
  rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== '') s.cells[key(r, c)] = { v: String(v) }; }));
  for (const [a, f] of formats) {
    const g = parseRange(a)!;
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
      const cell = (s.cells[key(r, c)] ??= {});
      cell.f = { ...cell.f, ...f };
    }
  }
  widths.forEach((w, i) => { s.widths[i] = w; });
  s.charts = charts.map((c) => ({ ...c, id: shortId() }));
  return s;
}
const range = (a: string) => parseRange(a)!;

function budget(): NewDoc {
  const items: [string, string, number, number][] = [
    ['Rent', 'Home', 18000, 18000], ['Groceries', 'Food', 6000, 6850], ['Eating out', 'Food', 2500, 3420], ['Electricity', 'Home', 1800, 1640],
    ['Internet', 'Home', 900, 900], ['Bus and metro', 'Travel', 1500, 1210], ['Weekend trip', 'Travel', 4000, 4600], ['Courses', 'Learning', 2000, 1499],
    ['Books', 'Learning', 800, 640], ['Phone', 'Home', 500, 499],
  ];
  const rows: Row[] = [
    ['Monthly budget'], ['Income', 50000], [],
    ['Item', 'Category', 'Planned', 'Actual', 'Left', 'Status', null, 'Category', 'Spent', 'Share'],
    ...items.map((it, i): Row => {
      const r = i + 5, extra: Row = i < 4 ? [null, ['Home', 'Food', 'Travel', 'Learning'][i], `=SUMIF($B$5:$B$14,H${r},$D$5:$D$14)`, `=I${r}/$D$15`] : [];
      return [...it, `=C${r}-D${r}`, `=IF(E${r}<0,"Over","OK")`, ...extra];
    }),
    ['Total', null, '=SUM(C5:C14)', '=SUM(D5:D14)', '=SUM(E5:E14)', '=IF(E15<0,"Over","OK")'],
    [], ['Saved this month', null, null, '=B2-D15'], ['Savings rate', null, null, '=D17/B2'],
  ];
  const rupee: Format = { num: 'rupee', dp: 0 };
  return {
    title: 'Monthly budget',
    sheets: [build('Budget', rows, [
      ['A1', TITLE], ['B2', rupee], ['C5:E15', rupee], ['I5:I8', rupee], ['J5:J8', { num: 'percent', dp: 1 }], ['D17', rupee], ['D18', { num: 'percent', dp: 1 }],
      ['A4:F4', HEAD], ['H4:J4', HEAD], ['C4:E4', { align: 'right' }], ['I4:J4', { align: 'right' }], ['A15:F15', TOTAL], ['A17:A18', { b: 1 }],
    ], [140, 96, 92, 92, 92, 72, 30, 110, 92, 72], [
      { type: 'pie', title: 'Where the money went', range: range('H4:I8'), x: 620, y: 216, w: 360, h: 260 },
    ])],
  };
}

function sales(): NewDoc {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
  const data: [string, number[]][] = [
    ['North', [420, 460, 510, 495, 560, 610]], ['South', [380, 372, 401, 440, 452, 498]], ['East', [290, 315, 300, 342, 371, 365]], ['West', [510, 498, 530, 575, 560, 642]],
  ];
  const report: Row[] = [
    ['Half-year sales (thousands)'], [],
    ['Region', ...months, 'Total', 'Trend', 'Growth'],
    ...data.map(([name, xs], i): Row => { const r = i + 4; return [name, ...xs, `=SUM(B${r}:G${r})`, `=SPARKLINE(B${r}:G${r})`, `=G${r}/B${r}-1`]; }),
    ['All', ...['B', 'C', 'D', 'E', 'F', 'G', 'H'].map((c) => `=SUM(${c}4:${c}7)`), '=SPARKLINE(B8:G8)', '=G8/B8-1'],
    [], ['Best region', '=INDEX(A4:A7,MATCH(MAX(H4:H7),H4:H7,0))'], ['Average month', '=AVERAGE(B8:G8)'], ['Half-year target', '=Targets!B2'], ['Reached', '=H8/B12'],
  ];
  return {
    title: 'Sales report',
    sheets: [
      build('Report', report, [
        ['A1', TITLE], ['A3:J3', HEAD], ['B3:H3', { align: 'right' }], ['J3', { align: 'right' }], ['A8:J8', TOTAL], ['B4:H8', { num: 'number', dp: 0 }], ['J4:J8', { num: 'percent', dp: 1 }],
        ['B11:B12', { num: 'number', dp: 0 }], ['B13', { num: 'percent', dp: 1 }], ['B10', { align: 'right', b: 1 }], ['A10:A13', { b: 1 }],
      ], [130, 72, 72, 72, 72, 72, 72, 80, 110, 80], [
        { type: 'column', title: 'Sales by region', range: range('A3:G7'), x: 236, y: 226, w: 470, h: 270 },
        { type: 'line', title: 'All regions', range: range('A8:G8'), x: 722, y: 226, w: 340, h: 270 },
      ]),
      build('Targets', [['Target', 'Thousands'], ['Half-year', 11000]], [['A1:B1', HEAD], ['B2', { num: 'number', dp: 0 }]], [120, 110]),
    ],
  };
}

function loan(): NewDoc {
  const rows: Row[] = [
    ['Loan calculator'], ['Change the three shaded cells'], [],
    ['Amount', 500000], ['Yearly rate', '9%'], ['Years', 5], [],
    ['Monthly payment', '=-PMT(B5/12,B6*12,B4)'], ['Total interest', '=SUM(F5:F364)'], ['Total paid', '=B4+B9'],
  ];
  const s = build('Loan', rows, [
    ['A1', TITLE], ['A2', { color: '#7b6f72' }], ['B4:B6', { bg: '#fbf0d9' }], ['B4', { num: 'rupee', dp: 0 }], ['B5', { num: 'percent', dp: 2 }], ['A8:B10', TOTAL], ['B8:B10', { num: 'rupee' }],
  ], [140, 130, 30, 70, 110, 110, 110, 130], [
    { type: 'area', title: 'Balance over time', range: range('H4:H64'), x: 850, y: 72, w: 440, h: 270 },
  ]);
  s.rows = 380;
  ['Month', 'Payment', 'Interest', 'Principal', 'Balance'].forEach((h, i) => { s.cells[key(3, 3 + i)] = { v: h, f: { ...HEAD, align: 'right' } }; });
  for (let r = 5; r <= 364; r++) {
    const prev = r === 5 ? '$B$4' : `H${r - 1}`;
    const cols = [
      r === 5 ? '1' : `=IF(D${r - 1}="","",IF(D${r - 1}>=$B$6*12,"",D${r - 1}+1))`,
      `=IF(D${r}="","",$B$8)`, `=IF(D${r}="","",${prev}*$B$5/12)`, `=IF(D${r}="","",E${r}-F${r})`, `=IF(D${r}="","",MAX(0,${prev}-G${r}))`,
    ];
    cols.forEach((v, i) => { s.cells[key(r - 1, 3 + i)] = i ? { v, f: { num: 'rupee', dp: 0 } } : { v }; });
  }
  return { title: 'Loan calculator', sheets: [s] };
}

export const blank = (): NewDoc => ({ title: 'Untitled spreadsheet', sheets: [newSheet(shortId(), 'Sheet1')] });

export const TEMPLATES = [
  { id: 'sales', name: 'Sales report', about: 'Charts, sparklines, two linked sheets', make: sales },
  { id: 'budget', name: 'Monthly budget', about: 'Categories, totals and a pie chart', make: budget },
  { id: 'loan', name: 'Loan calculator', about: 'A payment plan that updates as you type', make: loan },
];

import type { ErrorCode, Scalar, Sparkline, Value } from '../types.ts';
import { isError, isSpark } from '../types.ts';
import { display, fromSerial, parseInput, toSerial } from '../format.ts';

/** Thrown inside the evaluator and caught at the cell (or by IFERROR). */
export class FormulaError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode) { super(code); this.code = code; }
}
export const fail = (code: ErrorCode): never => { throw new FormulaError(code); };

/** A rectangular block of values read from a range. */
export class Grid {
  rows: Value[][];
  constructor(rows: Value[][]) { this.rows = rows; }
  get h() { return this.rows.length; }
  get w() { return this.rows[0]?.length ?? 0; }
  flat(): Value[] { return this.rows.flat(); }
}
export type Arg = Value | Grid;

export function scalar(a: Arg): Scalar {
  if (a instanceof Grid) {
    if (a.h !== 1 || a.w !== 1) return fail('#VALUE!');
    a = a.rows[0][0];
  }
  if (isError(a)) return fail(a.error);
  if (isSpark(a)) return null;
  return a;
}
export function num(a: Arg): number {
  const v = scalar(a);
  if (typeof v === 'number') return v;
  if (v === null) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const p = parseInput(v).v;
  return typeof p === 'number' ? p : fail('#VALUE!');
}
export function str(a: Arg): string {
  const v = scalar(a);
  return v === null ? '' : display(v);
}
export function bool(a: Arg): boolean {
  const v = scalar(a);
  if (typeof v === 'string') {
    const u = v.toUpperCase();
    return u === 'TRUE' ? true : u === 'FALSE' ? false : fail('#VALUE!');
  }
  return !!v;
}

/** Ordering across types: numbers, then text (case-insensitive), then booleans. */
export function compare(a: Scalar, b: Scalar): number {
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  const rank = (v: Scalar) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'string') { a = a.toLowerCase(); b = (b as string).toLowerCase(); }
  return a < b! ? -1 : a > b! ? 1 : 0;
}

/** Numbers for aggregates: ranges skip text and blanks, direct arguments are coerced. */
function nums(args: Arg[]): number[] {
  const out: number[] = [];
  for (const a of args) {
    if (a instanceof Grid) {
      for (const row of a.rows) for (const v of row) {
        if (isError(v)) fail(v.error);
        if (typeof v === 'number') out.push(v);
      }
    } else out.push(num(a));
  }
  return out;
}
const flat = (args: Arg[]): Value[] => args.flatMap((a) => (a instanceof Grid ? a.flat() : [a]));
const sum = (xs: number[]) => { let t = 0; for (const x of xs) t += x; return t; };
const some = (xs: number[], code: ErrorCode = '#NUM!') => (xs.length ? xs : fail(code));
const finite = (n: number) => (Number.isFinite(n) ? n : fail('#NUM!'));
const grid = (a: Arg) => (a instanceof Grid ? a : new Grid([[a]]));

function variance(xs: number[], ddof: number): number {
  if (xs.length <= ddof) return fail('#DIV/0!');
  const m = sum(xs) / xs.length;
  return sum(xs.map((x) => (x - m) ** 2)) / (xs.length - ddof);
}

/** Linear-time `*` and `?` matching, so a hostile pattern cannot hang the page. */
export function wildcard(pattern: string, text: string): boolean {
  let p = 0, t = 0, star = -1, mark = 0;
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === '*') { star = p++; mark = t; }
    else if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) { p++; t++; }
    else if (star >= 0) { p = star + 1; t = ++mark; }
    else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

/** Builds the test behind SUMIF-style criteria: `>10`, `<>done`, `app*`. */
export function criterion(a: Arg): (v: Value) => boolean {
  const c = scalar(a);
  if (typeof c !== 'string') return (v) => !isError(v) && !isSpark(v) && v !== null && compare(v, c) === 0;
  const m = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(c)!;
  const op = m[1] ?? '=', target = parseInput(m[2]).v;
  return (v) => {
    if (isError(v) || isSpark(v)) return false;
    let hit: boolean;
    if (op === '=' || op === '<>') {
      if (target === null) hit = v === null || v === '';
      else if (typeof target === 'string') hit = typeof v === 'string' && wildcard(target.toLowerCase(), v.toLowerCase());
      else hit = v !== null && compare(v, target) === 0;
      return op === '=' ? hit : !hit;
    }
    if (v === null || typeof v !== typeof target) return false;
    const d = compare(v, target);
    return op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : d >= 0;
  };
}

/** Values of `target` where every (range, criterion) pair matches. */
function matching(target: Grid | null, pairs: Arg[]): Value[] {
  if (pairs.length < 2 || pairs.length % 2) return fail('#N/A');
  const tests: [Grid, (v: Value) => boolean][] = [];
  for (let i = 0; i < pairs.length; i += 2) tests.push([grid(pairs[i]), criterion(pairs[i + 1])]);
  const base = tests[0][0];
  for (const [g] of tests) if (g.h !== base.h || g.w !== base.w) fail('#VALUE!');
  const out: Value[] = [];
  for (let r = 0; r < base.h; r++) for (let c = 0; c < base.w; c++) {
    if (tests.every(([g, ok]) => ok(g.rows[r][c]))) out.push(target ? target.rows[r]?.[c] ?? null : 1);
  }
  return out;
}

const vector = (g: Grid): Value[] => (g.w === 1 ? g.rows.map((r) => r[0]) : g.h === 1 ? g.rows[0] : fail('#N/A'));
const same = (a: Value, b: Scalar) => !isError(a) && !isSpark(a) && a !== null && compare(a, b) === 0;

/** mode 0: exact (wildcards allowed); 1: largest <= x; -1: smallest >= x. */
function locate(x: Scalar, list: Value[], mode: number): number {
  if (mode === 0) {
    if (typeof x === 'string' && /[*?]/.test(x)) {
      return list.findIndex((v) => typeof v === 'string' && wildcard(x.toLowerCase(), v.toLowerCase()));
    }
    return list.findIndex((v) => same(v, x));
  }
  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v === null || isError(v) || isSpark(v) || typeof v !== typeof x) continue;
    const d = compare(v, x) * mode;
    if (d <= 0) best = i; else break;
  }
  return best;
}
function lookup(args: Arg[], vertical: boolean): Value {
  const x = scalar(args[0]), g = grid(args[1]), index = Math.trunc(num(args[2]));
  const approx = args[3] === undefined ? true : bool(args[3]);
  if (index < 1) fail('#VALUE!');
  if (index > (vertical ? g.w : g.h)) fail('#REF!');
  const i = locate(x, vertical ? g.rows.map((r) => r[0]) : g.rows[0], approx ? 1 : 0);
  if (i < 0) fail('#N/A');
  return vertical ? g.rows[i][index - 1] : g.rows[index - 1][i];
}

function round(x: number, dp: number, fn: (n: number) => number): number {
  const shift = (n: number, e: number) => { const [m, p = '0'] = String(n).split('e'); return +`${m}e${+p + e}`; };
  dp = Math.trunc(dp);
  return finite(Math.sign(x) * shift(fn(shift(Math.abs(x), dp)), -dp));
}
const part = (a: Arg) => { const n = num(a); return n < 0 ? fail('#NUM!') : fromSerial(n); };
function addMonths(a: Arg, months: Arg, end: boolean): number {
  const d = part(a), y = d.getUTCFullYear(), m = d.getUTCMonth() + Math.trunc(num(months));
  const last = new Date(Date.UTC(y, m + 1, 0));
  const day = end ? last.getUTCDate() : Math.min(d.getUTCDate(), last.getUTCDate());
  return toSerial(last.getUTCFullYear(), last.getUTCMonth() + 1, day);
}
function payment(rate: number, n: number, pv: number, fv = 0, due = 0): number {
  if (n === 0) return fail('#NUM!');
  if (rate === 0) return -(pv + fv) / n;
  const q = (1 + rate) ** n;
  return finite((-rate * (pv * q + fv)) / ((1 + rate * due) * (q - 1)));
}
const opt = (a: Arg | undefined, d: number) => (a === undefined ? d : num(a));

interface Fn {
  min: number;
  max: number;
  sig: string;
  about: string;
  run: (a: Arg[]) => Value;
  volatile?: true;
  date?: true;
}
const INF = Infinity;
const F: Record<string, Fn> = Object.create(null);
const def = (name: string, min: number, max: number, sig: string, about: string, run: Fn['run'], extra: Partial<Fn> = {}) => {
  F[name] = { min, max, sig, about, run, ...extra };
};
const math = (name: string, about: string, fn: (n: number) => number) => def(name, 1, 1, 'number', about, ([a]) => finite(fn(num(a))));

// Totals and statistics
const extreme = (xs: number[], pick: (a: number, b: number) => number) => (xs.length ? xs.reduce((m, x) => pick(m, x)) : 0);
def('SUM', 1, INF, 'value1, value2, …', 'Adds numbers', (a) => sum(nums(a)));
def('AVERAGE', 1, INF, 'value1, value2, …', 'Mean of the numbers', (a) => { const x = some(nums(a), '#DIV/0!'); return sum(x) / x.length; });
def('MIN', 1, INF, 'value1, value2, …', 'Smallest number', (a) => extreme(nums(a), Math.min));
def('MAX', 1, INF, 'value1, value2, …', 'Largest number', (a) => extreme(nums(a), Math.max));
def('COUNT', 1, INF, 'value1, value2, …', 'How many cells hold numbers', (a) => flat(a).filter((v) => typeof v === 'number').length);
def('COUNTA', 1, INF, 'value1, value2, …', 'How many cells are not empty', (a) => flat(a).filter((v) => v !== null).length);
def('COUNTBLANK', 1, 1, 'range', 'How many cells are empty', (a) => flat(a).filter((v) => v === null || v === '').length);
def('PRODUCT', 1, INF, 'value1, value2, …', 'Multiplies numbers', (a) => finite(nums(a).reduce((p, x) => p * x, 1)));
def('MEDIAN', 1, INF, 'value1, value2, …', 'Middle value', (a) => {
  const x = some(nums(a)).sort((p, q) => p - q), m = x.length >> 1;
  return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
});
def('MODE', 1, INF, 'value1, value2, …', 'Most common number', (a) => {
  const n = new Map<number, number>();
  for (const x of nums(a)) n.set(x, (n.get(x) ?? 0) + 1);
  let best = NaN, top = 1;
  for (const [x, k] of n) if (k > top) { top = k; best = x; }
  return top > 1 ? best : fail('#N/A');
});
def('STDEV', 1, INF, 'value1, value2, …', 'Standard deviation of a sample', (a) => Math.sqrt(variance(nums(a), 1)));
def('STDEVP', 1, INF, 'value1, value2, …', 'Standard deviation of a population', (a) => Math.sqrt(variance(nums(a), 0)));
def('VAR', 1, INF, 'value1, value2, …', 'Variance of a sample', (a) => variance(nums(a), 1));
const nth = (a: Arg[], dir: 1 | -1) => {
  const x = nums([a[0]]).sort((p, q) => (p - q) * dir), k = Math.trunc(num(a[1]));
  return k < 1 || k > x.length ? fail('#NUM!') : x[k - 1];
};
def('LARGE', 2, 2, 'range, k', 'k-th largest number', (a) => nth(a, -1));
def('SMALL', 2, 2, 'range, k', 'k-th smallest number', (a) => nth(a, 1));
def('RANK', 2, 3, 'number, range, [ascending]', 'Position of a number in a list', (a) => {
  const x = num(a[0]), up = opt(a[2], 0) !== 0, list = nums([a[1]]);
  return list.includes(x) ? 1 + list.filter((y) => (up ? y < x : y > x)).length : fail('#N/A');
});
def('SUMIF', 2, 3, 'range, criterion, [sum_range]', 'Adds the cells that match', (a) => sum(nums([new Grid([matching(grid(a[2] ?? a[0]), [a[0], a[1]])])])));
def('SUMIFS', 3, INF, 'sum_range, range1, criterion1, …', 'Adds the cells that match every test', (a) => sum(nums([new Grid([matching(grid(a[0]), a.slice(1))])])));
def('COUNTIF', 2, 2, 'range, criterion', 'Counts the cells that match', (a) => matching(null, a).length);
def('COUNTIFS', 2, INF, 'range1, criterion1, …', 'Counts rows that match every test', (a) => matching(null, a).length);
def('AVERAGEIF', 2, 3, 'range, criterion, [average_range]', 'Mean of the cells that match', (a) => {
  const x = some(nums([new Grid([matching(grid(a[2] ?? a[0]), [a[0], a[1]])])]), '#DIV/0!');
  return sum(x) / x.length;
});
def('SUMPRODUCT', 1, INF, 'range1, range2, …', 'Multiplies ranges pairwise, then adds', (a) => {
  const gs = a.map(grid), [g] = gs;
  if (gs.some((x) => x.h !== g.h || x.w !== g.w)) fail('#VALUE!');
  let t = 0;
  for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) {
    let p = 1;
    for (const x of gs) { const v = x.rows[r][c]; if (isError(v)) fail(v.error); p *= typeof v === 'number' ? v : 0; }
    t += p;
  }
  return t;
});

// Maths
def('ROUND', 1, 2, 'number, [places]', 'Rounds to the nearest', (a) => round(num(a[0]), opt(a[1], 0), Math.round));
def('ROUNDUP', 1, 2, 'number, [places]', 'Rounds away from zero', (a) => round(num(a[0]), opt(a[1], 0), Math.ceil));
def('ROUNDDOWN', 1, 2, 'number, [places]', 'Rounds towards zero', (a) => round(num(a[0]), opt(a[1], 0), Math.floor));
def('MOD', 2, 2, 'number, divisor', 'Remainder after division', (a) => { const d = num(a[1]); return d === 0 ? fail('#DIV/0!') : num(a[0]) - d * Math.floor(num(a[0]) / d); });
def('POWER', 2, 2, 'base, exponent', 'Raises to a power', (a) => finite(num(a[0]) ** num(a[1])));
def('LOG', 1, 2, 'number, [base]', 'Logarithm (base 10 by default)', (a) => finite(Math.log(num(a[0])) / Math.log(opt(a[1], 10))));
def('CEILING', 1, 2, 'number, [multiple]', 'Rounds up to a multiple', (a) => { const m = opt(a[1], 1); return m === 0 ? 0 : Math.ceil(num(a[0]) / m) * m; });
def('FLOOR', 1, 2, 'number, [multiple]', 'Rounds down to a multiple', (a) => { const m = opt(a[1], 1); return m === 0 ? fail('#DIV/0!') : Math.floor(num(a[0]) / m) * m; });
math('INT', 'Rounds down to a whole number', Math.floor);
math('ABS', 'Distance from zero', Math.abs);
math('SQRT', 'Square root', Math.sqrt);
math('EXP', 'e raised to a power', Math.exp);
math('LN', 'Natural logarithm', Math.log);
math('SIGN', '-1, 0 or 1', Math.sign);
math('SIN', 'Sine (radians)', Math.sin);
math('COS', 'Cosine (radians)', Math.cos);
math('TAN', 'Tangent (radians)', Math.tan);
def('PI', 0, 0, '', '3.14159…', () => Math.PI);
def('RAND', 0, 0, '', 'Random number from 0 to 1', () => Math.random(), { volatile: true });
def('RANDBETWEEN', 2, 2, 'low, high', 'Random whole number', (a) => {
  const lo = Math.ceil(num(a[0])), hi = Math.floor(num(a[1]));
  return hi < lo ? fail('#NUM!') : lo + Math.floor(Math.random() * (hi - lo + 1));
}, { volatile: true });

// Logic (IF, IFS, IFERROR and SWITCH are lazy and live in the evaluator)
const logicals = (a: Arg[]) => some(flat(a).filter((v) => v !== null).map((v) => +bool(v)), '#VALUE!');
def('AND', 1, INF, 'test1, test2, …', 'TRUE when every test is true', (a) => logicals(a).every(Boolean));
def('OR', 1, INF, 'test1, test2, …', 'TRUE when any test is true', (a) => logicals(a).some(Boolean));
def('XOR', 1, INF, 'test1, test2, …', 'TRUE when an odd number are true', (a) => sum(logicals(a)) % 2 === 1);
def('NOT', 1, 1, 'test', 'Flips TRUE and FALSE', ([a]) => !bool(a));
const first = (a: Arg): Value => (a instanceof Grid ? a.rows[0]?.[0] ?? null : a);
def('ISBLANK', 1, 1, 'value', 'TRUE for an empty cell', ([a]) => first(a) === null);
def('ISNUMBER', 1, 1, 'value', 'TRUE for a number', ([a]) => typeof first(a) === 'number');
def('ISTEXT', 1, 1, 'value', 'TRUE for text', ([a]) => typeof first(a) === 'string');
def('ISERROR', 1, 1, 'value', 'TRUE for any error', ([a]) => isError(first(a)));

// Lookup
def('VLOOKUP', 3, 4, 'key, range, column, [sorted]', 'Finds a row by its first column', (a) => lookup(a, true));
def('HLOOKUP', 3, 4, 'key, range, row, [sorted]', 'Finds a column by its first row', (a) => lookup(a, false));
def('XLOOKUP', 3, 4, 'key, lookup_range, result_range, [if_missing]', 'Finds a value in one range and returns another', (a) => {
  const i = locate(scalar(a[0]), vector(grid(a[1])), 0), out = vector(grid(a[2]));
  if (i < 0) return a[3] === undefined ? fail('#N/A') : scalar(a[3]);
  return i < out.length ? out[i] : fail('#REF!');
});
def('MATCH', 2, 3, 'key, range, [type]', 'Position of a value in a range', (a) => {
  const i = locate(scalar(a[0]), vector(grid(a[1])), Math.sign(opt(a[2], 1)));
  return i < 0 ? fail('#N/A') : i + 1;
});
def('INDEX', 2, 3, 'range, row, [column]', 'Value at a position in a range', (a) => {
  const g = grid(a[0]);
  let r = Math.trunc(num(a[1])), c = Math.trunc(opt(a[2], 1));
  if (a[2] === undefined && g.h === 1) { c = r; r = 1; }
  return r < 1 || c < 1 || r > g.h || c > g.w ? fail('#REF!') : g.rows[r - 1][c - 1];
});
def('CHOOSE', 2, INF, 'index, choice1, …', 'Picks from a list', (a) => { const i = Math.trunc(num(a[0])); return i < 1 || i >= a.length ? fail('#NUM!') : scalar(a[i]); });
def('ROWS', 1, 1, 'range', 'Number of rows', ([a]) => grid(a).h);
def('COLUMNS', 1, 1, 'range', 'Number of columns', ([a]) => grid(a).w);

// Text
def('CONCATENATE', 1, INF, 'text1, text2, …', 'Joins text', (a) => flat(a).map(str).join(''));
F.CONCAT = F.CONCATENATE;
def('TEXTJOIN', 3, INF, 'separator, skip_empty, text1, …', 'Joins text with a separator', (a) => {
  const parts = flat(a.slice(2)).map(str);
  return (bool(a[1]) ? parts.filter((s) => s !== '') : parts).join(str(a[0]));
});
const count = (a: Arg | undefined) => { const n = Math.trunc(opt(a, 1)); return n < 0 ? fail('#VALUE!') : n; };
def('LEFT', 1, 2, 'text, [count]', 'First characters', (a) => str(a[0]).slice(0, count(a[1])));
def('RIGHT', 1, 2, 'text, [count]', 'Last characters', (a) => { const s = str(a[0]); return s.slice(Math.max(0, s.length - count(a[1]))); });
def('MID', 3, 3, 'text, start, count', 'Characters from the middle', (a) => { const i = num(a[1]); return i < 1 ? fail('#VALUE!') : str(a[0]).substr(Math.trunc(i) - 1, count(a[2])); });
def('LEN', 1, 1, 'text', 'Number of characters', ([a]) => str(a).length);
def('UPPER', 1, 1, 'text', 'Capital letters', ([a]) => str(a).toUpperCase());
def('LOWER', 1, 1, 'text', 'Small letters', ([a]) => str(a).toLowerCase());
def('PROPER', 1, 1, 'text', 'Capitalises Each Word', ([a]) => str(a).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, p, c) => p + c.toUpperCase()));
def('TRIM', 1, 1, 'text', 'Removes extra spaces', ([a]) => str(a).trim().replace(/ +/g, ' '));
def('EXACT', 2, 2, 'text1, text2', 'Case-sensitive comparison', (a) => str(a[0]) === str(a[1]));
def('REPT', 2, 2, 'text, times', 'Repeats text', (a) => { const s = str(a[0]), n = count(a[1]); return s.length * n > 30000 ? fail('#VALUE!') : s.repeat(n); });
def('SUBSTITUTE', 3, 4, 'text, find, replace, [which]', 'Replaces text', (a) => {
  const s = str(a[0]), f = str(a[1]), r = str(a[2]);
  if (!f) return s;
  if (a[3] === undefined) return s.split(f).join(r);
  const parts = s.split(f), k = Math.trunc(num(a[3]));
  return k < 1 || k >= parts.length ? s : parts.slice(0, k).join(f) + r + parts.slice(k).join(f);
});
const find = (a: Arg[], fold: (s: string) => string) => { const i = fold(str(a[1])).indexOf(fold(str(a[0])), opt(a[2], 1) - 1); return i < 0 ? fail('#VALUE!') : i + 1; };
def('FIND', 2, 3, 'find, text, [start]', 'Position of text (case-sensitive)', (a) => find(a, (s) => s));
def('SEARCH', 2, 3, 'find, text, [start]', 'Position of text (any case)', (a) => find(a, (s) => s.toLowerCase()));
def('VALUE', 1, 1, 'text', 'Text to number', ([a]) => num(a));
def('TEXT', 2, 2, 'number, pattern', 'Formats a number, e.g. "0.00" or "yyyy-mm-dd"', (a) => {
  const n = num(a[0]), p = str(a[1]);
  if (/[ymd]/i.test(p)) {
    const d = fromSerial(n), mm = d.getUTCMonth(), pad = (x: number) => String(x).padStart(2, '0');
    const month = d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }), day = d.toLocaleString('en-US', { weekday: 'long', timeZone: 'UTC' });
    const map: Record<string, string> = {
      yyyy: String(d.getUTCFullYear()), yy: pad(d.getUTCFullYear() % 100), mmmm: month, mmm: month.slice(0, 3),
      mm: pad(mm + 1), m: String(mm + 1), dddd: day, ddd: day.slice(0, 3), dd: pad(d.getUTCDate()), d: String(d.getUTCDate()),
    };
    return p.replace(/yyyy|yy|m{1,4}|d{1,4}/gi, (t) => map[t.toLowerCase()]);
  }
  const m = /^([^0#]*)([0#,]*)(?:\.([0#]+))?(%?)(.*)$/.exec(p)!;
  const dp = Math.min(20, m[3]?.length ?? 0), v = m[4] ? n * 100 : n;
  return m[1] + v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp, useGrouping: m[2].includes(',') }) + m[4] + m[5];
});

// Dates
const now = () => { const d = new Date(); return toSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()) + (d.getHours() * 60 + d.getMinutes()) / 1440; };
def('TODAY', 0, 0, '', 'Today’s date', () => Math.floor(now()), { volatile: true, date: true });
def('NOW', 0, 0, '', 'Current date and time', now, { volatile: true, date: true });
def('DATE', 3, 3, 'year, month, day', 'Builds a date', (a) => finite(toSerial(Math.trunc(num(a[0])), Math.trunc(num(a[1])), Math.trunc(num(a[2])))), { date: true });
def('YEAR', 1, 1, 'date', 'Year of a date', ([a]) => part(a).getUTCFullYear());
def('MONTH', 1, 1, 'date', 'Month of a date', ([a]) => part(a).getUTCMonth() + 1);
def('DAY', 1, 1, 'date', 'Day of the month', ([a]) => part(a).getUTCDate());
def('WEEKDAY', 1, 1, 'date', 'Day of the week, Sunday = 1', ([a]) => part(a).getUTCDay() + 1);
def('DAYS', 2, 2, 'end, start', 'Days between two dates', (a) => Math.floor(num(a[0])) - Math.floor(num(a[1])));
def('EDATE', 2, 2, 'date, months', 'Same day, some months later', (a) => addMonths(a[0], a[1], false), { date: true });
def('EOMONTH', 2, 2, 'date, months', 'Last day of a month', (a) => addMonths(a[0], a[1], true), { date: true });

// Money
def('PMT', 3, 5, 'rate, periods, present_value, [future_value], [due]', 'Loan payment per period', (a) => payment(num(a[0]), num(a[1]), num(a[2]), opt(a[3], 0), opt(a[4], 0)));
def('FV', 3, 4, 'rate, periods, payment, [present_value]', 'Future value of savings', (a) => {
  const r = num(a[0]), n = num(a[1]), p = num(a[2]), pv = opt(a[3], 0), q = (1 + r) ** n;
  return finite(r === 0 ? -(pv + p * n) : -(pv * q + (p * (q - 1)) / r));
});
def('PV', 3, 4, 'rate, periods, payment, [future_value]', 'Present value of payments', (a) => {
  const r = num(a[0]), n = num(a[1]), p = num(a[2]), fv = opt(a[3], 0), q = (1 + r) ** n;
  return finite(r === 0 ? -(fv + p * n) : -(fv + (p * (q - 1)) / r) / q);
});
def('NPV', 2, INF, 'rate, value1, …', 'Net present value', (a) => { const r = num(a[0]); return finite(sum(nums(a.slice(1)).map((x, i) => x / (1 + r) ** (i + 1)))); });

def('SPARKLINE', 1, 1, 'range', 'Tiny line chart inside a cell', (a): Sparkline => ({ spark: nums(a) }));

export const FUNCTIONS = F;

const LAZY: Record<string, [string, string]> = {
  IF: ['test, then, [else]', 'Picks one of two values'],
  IFS: ['test1, value1, …', 'First value whose test is true'],
  IFERROR: ['value, fallback', 'Replaces an error'],
  SWITCH: ['value, case1, result1, …, [default]', 'Matches a value against cases'],
  ROW: ['[cell]', 'Row number'],
  COLUMN: ['[cell]', 'Column number'],
};
export const CATALOG = [
  ...Object.entries(F).map(([name, f]) => ({ name, sig: f.sig, about: f.about })),
  ...Object.entries(LAZY).map(([name, [sig, about]]) => ({ name, sig, about })),
].sort((a, b) => (a.name < b.name ? -1 : 1));

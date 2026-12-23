import type { Format, NumberFormat, Scalar, Value } from './types.ts';
import { isError, isSpark } from './types.ts';

const DAY = 86400000;
const EPOCH = Date.UTC(1899, 11, 30); // spreadsheet day zero

export const toSerial = (y: number, m: number, d: number) => (Date.UTC(y, m - 1, d) - EPOCH) / DAY;
export const fromSerial = (n: number) => new Date(EPOCH + Math.floor(n) * DAY);
export const isoDate = (n: number) => {
  const d = fromSerial(n);
  return Number.isNaN(d.getTime()) ? '#NUM!' : d.toISOString().slice(0, 10);
};

/** Turns typed text into a value, and notes the format it implies (12% -> 0.12, percent). */
export function parseInput(raw: string): { v: Scalar; num?: NumberFormat } {
  if (raw === '') return { v: null };
  if (raw[0] === "'") return { v: raw.slice(1) };
  const s = raw.trim();
  const up = s.toUpperCase();
  if (up === 'TRUE') return { v: true };
  if (up === 'FALSE') return { v: false };
  let m = /^(-?)([$₹]?)(-?)(\d{1,3}(?:,\d{2,3})+|\d+|(?=\.))(\.\d*)?(e[+-]?\d+)?(%?)$/i.exec(s);
  if (m && (m[4] || (m[5] && m[5].length > 1))) {
    const n = +((m[4] || '0').replaceAll(',', '') + (m[5] ?? '') + (m[6] ?? ''));
    if (Number.isFinite(n)) {
      const v = (m[1] || m[3] ? -1 : 1) * n;
      if (m[7]) return { v: v / 100, num: 'percent' };
      if (m[2]) return { v, num: m[2] === '₹' ? 'rupee' : 'currency' };
      return { v };
    }
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const n = toSerial(+m[1], +m[2], +m[3]);
    const d = fromSerial(n);
    if (d.getUTCMonth() + 1 === +m[2] && d.getUTCDate() === +m[3]) return { v: n, num: 'date' };
  }
  return { v: raw };
}

const cache = new Map<string, Intl.NumberFormat>();
function nf(min: number, max: number, group = true, locale = 'en-US'): Intl.NumberFormat {
  const k = `${min}/${max}/${group}/${locale}`;
  let f = cache.get(k);
  if (!f) cache.set(k, (f = new Intl.NumberFormat(locale, { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: group })));
  return f;
}

/** General format: hides binary noise, so 0.1+0.2 reads 0.3. */
export function plainNumber(n: number): string {
  if (n === 0) return '0';
  const a = Math.abs(n);
  if (a >= 1e15 || a < 1e-9) return n.toExponential(5).replace(/\.?0+e/, 'e').toUpperCase();
  return String(+n.toPrecision(12));
}

export function display(v: Value, f?: Format, implied?: NumberFormat): string {
  if (v === null || isSpark(v)) return '';
  if (isError(v)) return v.error;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return v;
  const num = f?.num && f.num !== 'auto' ? f.num : implied ?? 'auto';
  const dp = f?.dp;
  const sign = v < 0 ? '-' : '';
  switch (num) {
    case 'number': return nf(dp ?? 2, dp ?? 2).format(v);
    case 'currency': return `${sign}$${nf(dp ?? 2, dp ?? 2).format(Math.abs(v))}`;
    case 'rupee': return `${sign}₹${nf(dp ?? 2, dp ?? 2, true, 'en-IN').format(Math.abs(v))}`;
    case 'percent': return `${dp === undefined && implied === 'percent' && !f?.num ? plainNumber(v * 100) : nf(dp ?? 2, dp ?? 2).format(v * 100)}%`;
    case 'date': return isoDate(v);
    default: return dp === undefined ? plainNumber(v) : nf(dp, dp, false).format(v);
  }
}

import type { Range } from './types.ts';

export const MAX_ROWS = 20000;
export const MAX_COLS = 702; // A..ZZ

export const key = (r: number, c: number) => `${r},${c}`;
export function unkey(k: string): [number, number] {
  const i = k.indexOf(',');
  return [+k.slice(0, i), +k.slice(i + 1)];
}

/** 0 -> A, 25 -> Z, 26 -> AA */
export function colName(c: number): string {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function colIndex(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}
export const addr = (r: number, c: number) => colName(c) + (r + 1);
export function rangeName(g: Range): string {
  const a = addr(g.r1, g.c1);
  return g.r1 === g.r2 && g.c1 === g.c2 ? a : `${a}:${addr(g.r2, g.c2)}`;
}
/** Parses `B2` or `B2:D9`; null when it isn't an address. */
export function parseRange(text: string): Range | null {
  const m = /^\s*([A-Z]{1,2})(\d{1,5})(?::([A-Z]{1,2})(\d{1,5}))?\s*$/i.exec(text);
  if (!m) return null;
  const c1 = colIndex(m[1]), r1 = +m[2] - 1;
  const c2 = m[3] ? colIndex(m[3]) : c1, r2 = m[4] ? +m[4] - 1 : r1;
  if (r1 < 0 || r2 < 0) return null;
  return normalize({ r1, c1, r2, c2 });
}
export const normalize = (g: Range): Range => ({
  r1: Math.min(g.r1, g.r2), c1: Math.min(g.c1, g.c2),
  r2: Math.max(g.r1, g.r2), c2: Math.max(g.c1, g.c2),
});
export const contains = (g: Range, r: number, c: number) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;

import type { Doc, NumberFormat, Range, Sheet, Value } from '../types.ts';
import { isError } from '../types.ts';
import { contains, key, unkey } from '../address.ts';
import { parseInput } from '../format.ts';
import { bool, compare, fail, FormulaError, FUNCTIONS, Grid, num, scalar, str, type Arg } from './functions.ts';
import { parse, type Node } from './parser.ts';

interface Formula { ast: Node; sheet: string; r: number; c: number; volatile: boolean; cells: string[]; ranges: string[] }
interface RangeDep { sheet: string; g: Range; users: Set<string> }

const EMPTY: ReadonlySet<string> = new Set();
/** Global cell id: `sheetId!row,col`. */
const gid = (sheet: string, k: string) => `${sheet}!${k}`;
const split = (id: string): [string, string] => { const i = id.lastIndexOf('!'); return [id.slice(0, i), id.slice(i + 1)]; };

/**
 * Holds computed values for a document and recalculates only what a change
 * can reach. Dependencies are kept as graph edges: single cells in a map, and
 * ranges as one shared node each, so SUM(A1:A10000) costs one edge, not 10,000.
 */
export class Engine {
  private doc: Doc;
  private values = new Map<string, Value>();
  private implied = new Map<string, NumberFormat>();
  private formulas = new Map<string, Formula>();
  private users = new Map<string, Set<string>>();
  private ranges = new Map<string, RangeDep>();
  private volatile = new Set<string>();
  private byName = new Map<string, Sheet>();
  private byId = new Map<string, Sheet>();
  /** Cells computed by the last update; used by tests and the status bar. */
  lastRecalc = 0;

  constructor(doc: Doc) { this.doc = doc; this.rebuild(doc); }

  get(sheet: string, r: number, c: number): Value { return this.values.get(gid(sheet, key(r, c))) ?? null; }
  /** Format suggested by the content itself, such as a typed `12%`. */
  hint(sheet: string, r: number, c: number): NumberFormat | undefined {
    const id = gid(sheet, key(r, c)), f = this.formulas.get(id);
    return f ? this.formatOf(f.ast, f) : this.implied.get(id);
  }

  /** Starts over. Needed when cells move, i.e. after structural changes. */
  rebuild(doc: Doc = this.doc) {
    this.doc = doc;
    for (const m of [this.values, this.implied, this.formulas, this.users, this.ranges, this.volatile]) m.clear();
    this.byName = new Map(doc.sheets.map((s) => [s.name.toLowerCase(), s]));
    this.byId = new Map(doc.sheets.map((s) => [s.id, s]));
    const all: string[] = [];
    for (const s of doc.sheets) for (const k in s.cells) { this.load(s, k); all.push(gid(s.id, k)); }
    this.recalc(all);
  }

  /** Reloads the given cells and everything that depends on them. */
  update(changed: { sheet: string; r: number; c: number }[]) {
    const ids: string[] = [];
    for (const { sheet, r, c } of changed) {
      const s = this.byId.get(sheet);
      if (!s) continue;
      const k = key(r, c);
      this.load(s, k);
      ids.push(gid(sheet, k));
    }
    this.recalc([...ids, ...this.volatile]);
  }

  private load(s: Sheet, k: string) {
    const id = gid(s.id, k), raw = s.cells[k]?.v ?? '';
    this.unlink(id);
    this.implied.delete(id);
    if (raw[0] !== '=' || raw.length === 1) {
      const { v, num: n } = s.cells[k]?.f?.num === 'text' && raw ? { v: raw, num: undefined } : parseInput(raw);
      if (v === null) this.values.delete(id); else this.values.set(id, v);
      if (n) this.implied.set(id, n);
      return;
    }
    let ast: Node;
    try { ast = parse(raw.slice(1)); } catch { ast = { t: 'err', v: '#ERROR!' }; }
    const [r, c] = unkey(k);
    const f: Formula = { ast, sheet: s.id, r, c, volatile: false, cells: [], ranges: [] };
    this.link(id, f, ast);
    this.formulas.set(id, f);
    if (f.volatile) this.volatile.add(id);
  }

  private sheetOf(name: string | null, f: Formula): Sheet | undefined {
    return name === null ? this.byId.get(f.sheet) : this.byName.get(name.toLowerCase());
  }

  /** Lets totals of money look like money and dates like dates. */
  private formatOf(n: Node, f: Formula): NumberFormat | undefined {
    if (n.t === 'call') {
      if (FUNCTIONS[n.name]?.date) return 'date';
      if (/^(SUM|AVERAGE|MIN|MAX|ROUND|MEDIAN)$/.test(n.name) && n.args[0]) return this.formatOf(n.args[0], f);
      return undefined;
    }
    if (n.t !== 'ref' && n.t !== 'range') return undefined;
    const s = this.sheetOf(n.sheet, f);
    if (!s) return undefined;
    const k = n.t === 'ref' ? key(n.r, n.c) : key(n.g.r1, n.g.c1);
    const cell = s.cells[k], own = cell?.f?.num;
    if (own && own !== 'auto') return own === 'text' ? undefined : own;
    return cell?.v && cell.v[0] !== '=' ? parseInput(cell.v).num : undefined;
  }

  private link(id: string, f: Formula, n: Node): void {
    switch (n.t) {
      case 'ref': {
        const s = this.sheetOf(n.sheet, f);
        if (!s) return;
        const dep = gid(s.id, key(n.r, n.c));
        let set = this.users.get(dep);
        if (!set) this.users.set(dep, (set = new Set()));
        set.add(id);
        f.cells.push(dep);
        return;
      }
      case 'range': {
        const s = this.sheetOf(n.sheet, f);
        if (!s) return;
        const rk = `${s.id}!${n.g.r1},${n.g.c1},${n.g.r2},${n.g.c2}`;
        let dep = this.ranges.get(rk);
        if (!dep) this.ranges.set(rk, (dep = { sheet: s.id, g: n.g, users: new Set() }));
        dep.users.add(id);
        f.ranges.push(rk);
        return;
      }
      case 'neg': case 'pct': return this.link(id, f, n.a);
      case 'bin': this.link(id, f, n.a); return this.link(id, f, n.b);
      case 'call':
        if (FUNCTIONS[n.name]?.volatile) f.volatile = true;
        for (const a of n.args) this.link(id, f, a);
    }
  }

  private unlink(id: string) {
    const f = this.formulas.get(id);
    if (!f) return;
    for (const d of f.cells) { const s = this.users.get(d); s?.delete(id); if (s?.size === 0) this.users.delete(d); }
    for (const d of f.ranges) { const s = this.ranges.get(d); s?.users.delete(id); if (s?.users.size === 0) this.ranges.delete(d); }
    this.formulas.delete(id);
    this.volatile.delete(id);
  }

  private dependents(id: string): Set<string> {
    const direct = this.users.get(id) ?? EMPTY;
    if (!this.ranges.size) return direct as Set<string>;
    const out = new Set(direct);
    const [sheet, k] = split(id), [r, c] = unkey(k);
    for (const d of this.ranges.values()) if (d.sheet === sheet && contains(d.g, r, c)) for (const u of d.users) out.add(u);
    return out;
  }

  /**
   * Finds every formula reachable from `seeds`, then evaluates them in
   * dependency order (Kahn's algorithm). Iterative, so a 10,000-row running
   * total can't overflow the stack. Anything left over is in a loop.
   */
  private recalc(seeds: string[]) {
    const waiting = new Map<string, number>();
    const edges = new Map<string, Set<string>>();
    const stack = [...new Set(seeds)];
    for (const id of stack) waiting.set(id, 0);
    while (stack.length) {
      const id = stack.pop()!;
      const next = this.dependents(id);
      edges.set(id, next);
      for (const u of next) {
        if (!waiting.has(u)) { waiting.set(u, 0); stack.push(u); }
        waiting.set(u, waiting.get(u)! + 1);
      }
    }
    const ready: string[] = [];
    for (const [id, n] of waiting) if (n === 0) ready.push(id);
    this.lastRecalc = 0;
    for (let i = 0; i < ready.length; i++) {
      const id = ready[i];
      this.compute(id);
      waiting.delete(id);
      for (const u of edges.get(id)!) {
        const n = waiting.get(u)! - 1;
        waiting.set(u, n);
        if (n === 0) ready.push(u);
      }
    }
    for (const id of waiting.keys()) if (this.formulas.has(id)) this.values.set(id, { error: '#CIRC!' });
  }

  private compute(id: string) {
    const f = this.formulas.get(id);
    if (!f) return;
    this.lastRecalc++;
    let v: Value;
    try {
      const out = this.eval(f.ast, f);
      if (out instanceof Grid) v = out.h === 1 && out.w === 1 ? out.rows[0][0] : { error: '#VALUE!' };
      else v = out;
      if (v === null) v = 0; // a reference to an empty cell shows 0
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      v = { error: e.code };
    }
    this.values.set(id, v);
  }

  private eval(n: Node, f: Formula): Arg {
    switch (n.t) {
      case 'lit': return n.v;
      case 'err': return fail(n.v);
      case 'ref': {
        const s = this.sheetOf(n.sheet, f) ?? fail('#REF!');
        return this.values.get(gid(s.id, key(n.r, n.c))) ?? null;
      }
      case 'range': {
        const s = this.sheetOf(n.sheet, f) ?? fail('#REF!');
        const rows: Value[][] = [];
        // Clip to the sheet, so A1:ZZ20000 doesn't build millions of blanks.
        const r2 = Math.min(n.g.r2, Math.max(n.g.r1, s.rows - 1)), c2 = Math.min(n.g.c2, Math.max(n.g.c1, s.cols - 1));
        for (let r = n.g.r1; r <= r2; r++) {
          const row: Value[] = [];
          for (let c = n.g.c1; c <= c2; c++) row.push(this.values.get(gid(s.id, key(r, c))) ?? null);
          rows.push(row);
        }
        return new Grid(rows);
      }
      case 'neg': return -num(this.eval(n.a, f));
      case 'pct': return num(this.eval(n.a, f)) / 100;
      case 'bin': return this.binary(n.op, this.eval(n.a, f), this.eval(n.b, f));
      case 'call': return this.call(n.name, n.args, f);
    }
  }

  private binary(op: string, a: Arg, b: Arg): Value {
    switch (op) {
      case '+': return num(a) + num(b);
      case '-': return num(a) - num(b);
      case '*': return num(a) * num(b);
      case '/': { const x = num(a), d = num(b); return d === 0 ? fail('#DIV/0!') : x / d; }
      case '^': { const v = num(a) ** num(b); return Number.isFinite(v) ? v : fail('#NUM!'); }
      case '&': return str(a) + str(b);
    }
    const d = compare(scalar(a), scalar(b));
    switch (op) {
      case '=': return d === 0;
      case '<>': return d !== 0;
      case '<': return d < 0;
      case '>': return d > 0;
      case '<=': return d <= 0;
      default: return d >= 0;
    }
  }

  private call(name: string, args: Node[], f: Formula): Arg {
    const ev = (n: Node) => this.eval(n, f);
    const arity = (min: number, max: number) => { if (args.length < min || args.length > max) fail('#N/A'); };
    // These only evaluate the branch they take, so they can't be plain functions.
    switch (name) {
      case 'IF':
        arity(2, 3);
        return bool(ev(args[0])) ? ev(args[1]) : args[2] ? ev(args[2]) : false;
      case 'IFS':
        arity(2, Infinity);
        for (let i = 0; i + 1 < args.length; i += 2) if (bool(ev(args[i]))) return ev(args[i + 1]);
        return fail('#N/A');
      case 'IFERROR': {
        arity(1, 2);
        const fallback = () => (args[1] ? ev(args[1]) : '');
        try {
          const v = ev(args[0]);
          return isError(v) ? fallback() : v;
        } catch (e) {
          if (e instanceof FormulaError) return fallback();
          throw e;
        }
      }
      case 'SWITCH': {
        arity(3, Infinity);
        const v = scalar(ev(args[0]));
        let i = 1;
        for (; i + 1 < args.length; i += 2) if (compare(v, scalar(ev(args[i]))) === 0) return ev(args[i + 1]);
        return i < args.length ? ev(args[i]) : fail('#N/A');
      }
      case 'ROW': case 'COLUMN': {
        arity(0, 1);
        const a = args[0], row = name === 'ROW';
        if (!a) return (row ? f.r : f.c) + 1;
        if (a.t === 'ref') return (row ? a.r : a.c) + 1;
        if (a.t === 'range') return (row ? a.g.r1 : a.g.c1) + 1;
        return fail('#VALUE!');
      }
    }
    const fn = FUNCTIONS[name];
    if (!fn) return fail('#NAME?');
    arity(fn.min, fn.max);
    // ISERROR must see the error rather than be stopped by it.
    if (name === 'ISERROR') {
      try { return fn.run([ev(args[0])]); } catch (e) { if (e instanceof FormulaError) return true; throw e; }
    }
    return fn.run(args.map(ev));
  }
}

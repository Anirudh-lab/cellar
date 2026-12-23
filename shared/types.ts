/** What a formula can produce. `null` is an empty cell. */
export type Scalar = number | string | boolean | null;
export interface CellError { error: ErrorCode }
export interface Sparkline { spark: number[] }
export type Value = Scalar | CellError | Sparkline;
export type ErrorCode = '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#N/A' | '#NUM!' | '#CIRC!' | '#ERROR!';

export type NumberFormat = 'auto' | 'plain' | 'number' | 'currency' | 'rupee' | 'percent' | 'date' | 'text';

export interface Format {
  b?: 1; i?: 1; s?: 1; u?: 1;
  color?: string;
  bg?: string;
  align?: 'left' | 'center' | 'right';
  num?: NumberFormat;
  /** Decimal places; undefined means the format's default. */
  dp?: number;
}

export interface Cell {
  /** Exactly what the user typed: `42`, `hello` or `=SUM(A1:A3)`. */
  v?: string;
  f?: Format;
}

export interface Range { r1: number; c1: number; r2: number; c2: number }

export type ChartType = 'column' | 'line' | 'area' | 'pie';
export interface Chart {
  id: string;
  type: ChartType;
  title: string;
  range: Range;
  x: number; y: number; w: number; h: number;
}

export interface Sheet {
  id: string;
  name: string;
  rows: number;
  cols: number;
  /** Sparse, keyed by `row,col` (zero-based). */
  cells: Record<string, Cell>;
  widths: Record<string, number>;
  charts: Chart[];
}

export interface Doc { id: string; title: string; sheets: Sheet[] }

export type Axis = 'r' | 'c';
/** `null` clears that half of the cell; leaving a key out keeps it as it was. */
export interface CellPatch { v?: string | null; f?: Format | null }

export type Op =
  | { t: 'set'; s: string; cells: [r: number, c: number, patch: CellPatch][] }
  | { t: 'ins'; s: string; axis: Axis; at: number; n: number }
  | { t: 'del'; s: string; axis: Axis; at: number; n: number }
  | { t: 'width'; s: string; c: number; w: number | null }
  | { t: 'chart'; s: string; id: string; chart: Chart | null }
  | { t: 'addSheet'; sheet: Sheet; at: number }
  | { t: 'delSheet'; s: string }
  | { t: 'renameSheet'; s: string; name: string }
  | { t: 'title'; title: string };

/** One accepted change set. `rev` is its position in the document's total order. */
export interface Entry { rev: number; id: string; ops: Op[] }

export interface Peer {
  id: string;
  name: string;
  color: string;
  sheet: string;
  range: Range | null;
}

export type ClientMessage =
  | { t: 'join'; doc: string; rev: number | null; name: string }
  | { t: 'ops'; id: string; base: number; ops: Op[] }
  | { t: 'cursor'; sheet: string; range: Range | null }
  | { t: 'rename'; name: string };

export type ServerMessage =
  | { t: 'init'; you: string; doc: Doc; rev: number; seen: string[]; peers: Peer[] }
  | { t: 'catchup'; you: string; entries: Entry[]; peers: Peer[] }
  | { t: 'entry'; entry: Entry }
  | { t: 'peers'; peers: Peer[] }
  | { t: 'reject'; id: string; reason: string }
  | { t: 'missing' };

export const isError = (v: unknown): v is CellError => typeof v === 'object' && v !== null && 'error' in v;
export const isSpark = (v: unknown): v is Sparkline => typeof v === 'object' && v !== null && 'spark' in v;

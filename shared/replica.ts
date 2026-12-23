import type { Doc, Entry, Op } from './types.ts';
import { applyOp, findSheet, invert, isStructural, transformLists } from './ops.ts';
import { Engine } from './formula/engine.ts';

interface Batch { id: string; ops: Op[] }

/**
 * One user's copy of a document. Local edits show at once and are sent one
 * batch at a time; while one is in flight, later edits queue behind it.
 *
 *   view = confirmed (what the server has) + inflight + queue
 */
export class Replica {
  view: Doc;
  engine: Engine;
  rev: number;
  /** Told about other people's changes, so the cursor can move with its row. */
  onRemote: ((ops: Op[]) => void) | null = null;
  private confirmed: Doc;
  private inflight: Batch | null = null;
  private queue: Op[] = [];
  private undos: Op[][] = [];
  private redos: Op[][] = [];
  private send: (id: string, base: number, ops: Op[]) => void;
  private newId: () => string;

  constructor(doc: Doc, rev: number, send: Replica['send'], newId: () => string) {
    this.confirmed = doc;
    this.view = structuredClone(doc);
    this.rev = rev;
    this.send = send;
    this.newId = newId;
    this.engine = new Engine(this.view);
  }

  get pending() { return this.inflight !== null || this.queue.length > 0; }
  get canUndo() { return this.undos.length > 0; }
  get canRedo() { return this.redos.length > 0; }

  /** Applies a local change. The list is one undo step. */
  edit(ops: Op[]) {
    if (!ops.length) return;
    this.undos.push(this.perform(ops));
    if (this.undos.length > 200) this.undos.shift();
    this.redos = [];
  }
  undo() { const ops = this.undos.pop(); if (ops) this.redos.push(this.perform(ops)); }
  redo() { const ops = this.redos.pop(); if (ops) this.undos.push(this.perform(ops)); }

  private perform(ops: Op[]): Op[] {
    const back: Op[] = [];
    for (const op of ops) { back.unshift(...invert(this.view, op)); applyOp(this.view, op); }
    this.refresh(ops);
    this.queue.push(...ops);
    this.flush();
    return back;
  }

  private flush() {
    if (this.inflight || !this.queue.length) return;
    this.inflight = { id: this.newId(), ops: this.queue };
    this.queue = [];
    this.send(this.inflight.id, this.rev, this.inflight.ops);
  }

  /** Handles a change the server accepted: ours, or someone else's. */
  receive(e: Entry) {
    if (e.rev <= this.rev) return;
    this.rev = e.rev;
    for (const op of e.ops) applyOp(this.confirmed, op);
    if (this.inflight?.id === e.id) {
      this.inflight = null;
      this.flush();
      return;
    }
    const clean = !this.pending;
    let theirs = e.ops;
    if (this.inflight) [this.inflight.ops, theirs] = transformLists(this.inflight.ops, theirs);
    [this.queue, theirs] = transformLists(this.queue, theirs);
    this.undos = this.undos.map((u) => transformLists(u, theirs)[0]).filter((u) => u.length);
    this.redos = this.redos.map((u) => transformLists(u, theirs)[0]).filter((u) => u.length);
    if (clean) {
      for (const op of theirs) applyOp(this.view, op);
      this.refresh(theirs);
    } else this.rebase();
    this.onRemote?.(theirs);
  }

  /** After reconnecting: send again whatever was never acknowledged. */
  resend() { if (this.inflight) this.send(this.inflight.id, this.rev, this.inflight.ops); else this.flush(); }

  /** Swaps in a fresh server copy, keeping edits it doesn't have yet. */
  reset(doc: Doc, rev: number, seen: string[]) {
    this.confirmed = doc;
    this.rev = rev;
    if (this.inflight && seen.includes(this.inflight.id)) this.inflight = null;
    this.rebase();
    this.resend();
  }

  /** The server refused our change, so drop everything it hasn't accepted. */
  reject(id: string) {
    if (this.inflight?.id !== id) return;
    this.inflight = null;
    this.queue = []; this.undos = []; this.redos = [];
    this.rebase();
  }

  private rebase() {
    this.view = structuredClone(this.confirmed);
    for (const op of [...(this.inflight?.ops ?? []), ...this.queue]) applyOp(this.view, op);
    this.engine.rebuild(this.view);
  }

  private refresh(ops: Op[]) {
    if (ops.some(isStructural)) return this.engine.rebuild(this.view);
    const cells = ops.flatMap((op) => (op.t === 'set' && findSheet(this.view, op.s) ? op.cells.map(([r, c]) => ({ sheet: op.s, r, c })) : []));
    if (cells.length) this.engine.update(cells);
  }
}

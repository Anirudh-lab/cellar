import type { Doc, Entry, Op } from './types.ts';
import { applyOp, transformLists } from './ops.ts';

const KEEP = 1000;

/**
 * The authority for one document. It puts incoming changes in a single order
 * and moves late ones past whatever their author hadn't seen yet.
 */
export class Room {
  doc: Doc;
  rev: number;
  private log: Entry[];

  constructor(doc: Doc, rev = 0, log: Entry[] = []) { this.doc = doc; this.rev = rev; this.log = log; }

  /** Rebuilds a room from a snapshot and the log around it. */
  static restore(doc: Doc, rev: number, log: Entry[]): Room {
    const room = new Room(doc, rev, log);
    for (const e of log) if (e.rev > rev) { for (const op of e.ops) applyOp(doc, op); room.rev = e.rev; }
    return room;
  }

  /**
   * Accepts changes made against revision `base`. Returns null when `base` is
   * too old to transform from, in which case the client must reload.
   * Sending the same id twice is safe: the first result is returned.
   */
  submit(id: string, base: number, ops: Op[]): { entry: Entry; fresh: boolean } | null {
    const known = this.log.find((e) => e.id === id);
    if (known) return { entry: known, fresh: false };
    const missed = this.since(base);
    if (!missed) return null;
    for (const e of missed) [ops] = transformLists(ops, e.ops);
    const entry: Entry = { rev: ++this.rev, id, ops };
    for (const op of ops) applyOp(this.doc, op);
    this.log.push(entry);
    if (this.log.length > KEEP * 2) this.log = this.log.slice(-KEEP);
    return { entry, fresh: true };
  }

  /** Entries after `rev`, or null when they are no longer kept. */
  since(rev: number): Entry[] | null {
    if (rev > this.rev || rev < 0) return null;
    if (rev === this.rev) return [];
    if (!this.log.length || this.log[0].rev > rev + 1) return null;
    return this.log.slice(rev + 1 - this.log[0].rev);
  }

  recentIds(): string[] { return this.log.map((e) => e.id); }
}

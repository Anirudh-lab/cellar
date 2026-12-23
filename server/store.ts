import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Doc, Entry } from '../shared/types.ts';
import { Room } from '../shared/room.ts';

/**
 * Durable storage. Every accepted change is written to a log before anyone
 * is told about it, and a full snapshot is taken now and then. Loading is
 * snapshot + replay, so a crash can't lose an acknowledged edit.
 */
export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS docs (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS log (doc TEXT NOT NULL, rev INTEGER NOT NULL, id TEXT NOT NULL, ops TEXT NOT NULL, PRIMARY KEY (doc, rev)) WITHOUT ROWID;
    `);
  }

  create(doc: Doc) { this.snapshot(doc, 0); }

  append(doc: string, e: Entry) {
    this.db.prepare('INSERT INTO log (doc, rev, id, ops) VALUES (?, ?, ?, ?)').run(doc, e.rev, e.id, JSON.stringify(e.ops));
  }

  snapshot(doc: Doc, rev: number) {
    this.db.prepare('INSERT INTO docs (id, rev, body, updated) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, body = excluded.body, updated = excluded.updated')
      .run(doc.id, rev, JSON.stringify(doc), Date.now());
    // Keep a tail so clients that were briefly offline can still catch up.
    this.db.prepare('DELETE FROM log WHERE doc = ? AND rev <= ?').run(doc.id, rev - 1000);
  }

  load(id: string): Room | null {
    const row = this.db.prepare('SELECT rev, body FROM docs WHERE id = ?').get(id) as { rev: number; body: string } | undefined;
    if (!row) return null;
    const log = (this.db.prepare('SELECT rev, id, ops FROM log WHERE doc = ? ORDER BY rev').all(id) as { rev: number; id: string; ops: string }[])
      .map((e): Entry => ({ rev: e.rev, id: e.id, ops: JSON.parse(e.ops) }));
    return Room.restore(JSON.parse(row.body), row.rev, log);
  }

  close() { this.db.close(); }
}

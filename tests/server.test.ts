import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/types.ts';
import { createApp } from '../server/app.ts';
import { Store } from '../server/store.ts';
import { makeDoc, put, raw } from './helpers.ts';

let dir: string, store: Store, app: ReturnType<typeof createApp>, base: string;
async function start() {
  store = new Store(join(dir, 'test.db'));
  app = createApp(store, join(dir, 'dist'));
  await new Promise<void>((ok) => app.http.listen(0, ok));
  base = `localhost:${(app.http.address() as AddressInfo).port}`;
}
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'cellar-')); await start(); });
afterEach(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true }); });

async function create() {
  const { title, sheets } = makeDoc({ A1: 'hello' });
  const res = await fetch(`http://${base}/api/docs`, { method: 'POST', body: JSON.stringify({ title, sheets }) });
  return ((await res.json()) as { id: string }).id;
}
async function connect(doc: string, rev: number | null = null) {
  const ws = new WebSocket(`ws://${base}/ws`), inbox: ServerMessage[] = [], waiting: (() => void)[] = [];
  ws.on('message', (d) => { inbox.push(JSON.parse(String(d))); waiting.splice(0).forEach((f) => f()); });
  await new Promise((ok) => ws.once('open', ok));
  const send = (m: ClientMessage) => ws.send(JSON.stringify(m));
  const next = async <T extends ServerMessage['t']>(t: T) => {
    for (;;) {
      const i = inbox.findIndex((m) => m.t === t);
      if (i >= 0) return inbox.splice(i, 1)[0] as Extract<ServerMessage, { t: T }>;
      await new Promise<void>((ok) => waiting.push(ok));
    }
  };
  send({ t: 'join', doc, rev, name: 'Test' });
  return { ws, send, next };
}

it('shares edits between two people', async () => {
  const id = await create();
  const a = await connect(id), b = await connect(id);
  await a.next('init'); await b.next('init');
  a.send({ t: 'ops', id: 'x1', base: 0, ops: [put('B1', 'hi')] });
  expect((await b.next('entry')).entry).toEqual({ rev: 1, id: 'x1', ops: [put('B1', 'hi')] });
  a.send({ t: 'cursor', sheet: 's1', range: { r1: 1, c1: 1, r2: 2, c2: 2 } });
  let seen = await b.next('peers');
  while (!seen.peers.some((p) => p.range)) seen = await b.next('peers');
  expect(seen.peers).toHaveLength(2);
});

it('keeps acknowledged edits after a crash', async () => {
  const id = await create();
  const a = await connect(id);
  await a.next('init');
  a.send({ t: 'ops', id: 'x1', base: 0, ops: [put('B1', 'saved')] });
  await a.next('entry');
  // Read through a second handle, as if the process had died before a snapshot.
  const other = new Store(join(dir, 'test.db'));
  const room = other.load(id)!;
  expect(room.rev).toBe(1);
  expect(raw(room.doc, 'B1')).toBe('saved');
  other.close();
});

it('sends only what was missed after a short disconnect, and ignores repeats', async () => {
  const id = await create();
  const a = await connect(id);
  await a.next('init');
  a.send({ t: 'ops', id: 'x1', base: 0, ops: [put('B1', '1')] });
  await a.next('entry');
  const b = await connect(id, 0);
  expect((await b.next('catchup')).entries.map((e) => e.id)).toEqual(['x1']);
  b.send({ t: 'ops', id: 'x1', base: 0, ops: [put('B1', '1')] });
  expect((await b.next('entry')).entry.rev).toBe(1);
});

it('refuses bad input', async () => {
  const id = await create();
  const a = await connect(id);
  await a.next('init');
  a.send({ t: 'ops', id: 'bad', base: 0, ops: [{ t: 'ins', s: 's1', axis: 'r', at: 0, n: -5 }] });
  expect((await a.next('reject')).id).toBe('bad');
  expect((await fetch(`http://${base}/api/docs`, { method: 'POST', body: '{"title":1}' })).status).toBe(400);
  const lost = await connect('no-such-document');
  await lost.next('missing');
  expect((await fetch(`http://${base}/..%2f..%2fpackage.json`)).status).toBe(404);
});

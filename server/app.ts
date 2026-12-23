import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, Doc, Peer, Range, ServerMessage } from '../shared/types.ts';
import type { Room } from '../shared/room.ts';
import { validDoc, validOps } from '../shared/validate.ts';
import type { Store } from './store.ts';

const COLORS = ['#c2410c', '#0f766e', '#4338ca', '#a16207', '#be185d', '#15803d', '#0369a1', '#7e22ce'];
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json',
};
const MAX_BODY = 8 * 1024 * 1024;
const SNAPSHOT_EVERY = 200;

interface Client { ws: WebSocket; peer: Peer; alive: boolean }
interface Live { room: Room; clients: Map<string, Client>; unsaved: number }

export function createApp(store: Store, dist: string) {
  const live = new Map<string, Live>();

  const http = createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) json(res, 500, { error: 'Something went wrong' }); else res.destroy();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path === '/api/health') return json(res, 200, { ok: true });
    if (path === '/api/docs' && req.method === 'POST') {
      const body = await readJson(req).catch(() => null);
      if (!validDoc(body)) return json(res, 400, { error: 'That is not a valid spreadsheet' });
      // Links are the only key to a document, so ids must be unguessable.
      const doc: Doc = { id: randomBytes(12).toString('base64url'), title: body.title, sheets: body.sheets };
      store.create(doc);
      return json(res, 201, { id: doc.id });
    }
    if (path.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });
    return serveFile(path, res);
  }

  async function serveFile(path: string, res: ServerResponse) {
    let file = join(dist, 'index.html');
    try {
      const wanted = normalize(join(dist, decodeURIComponent(path)));
      if (wanted.startsWith(dist + sep) && (await stat(wanted)).isFile()) file = wanted;
      else await stat(file);
    } catch {
      if (extname(path) || !(await stat(file).catch(() => null))) { res.writeHead(404).end('Not found'); return; }
    }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: MAX_BODY });

  wss.on('connection', (ws) => {
    const id = randomUUID().slice(0, 8);
    let docId = '';
    let me: Client | null = null;
    const send = (m: ServerMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };

    ws.on('error', () => ws.terminate());
    ws.on('pong', () => { if (me) me.alive = true; });
    ws.on('message', (data) => {
      let m: ClientMessage;
      try { m = JSON.parse(String(data)); } catch { return ws.close(1003, 'Expected JSON'); }
      if (typeof m !== 'object' || m === null) return ws.close(1003, 'Expected an object');
      const l = live.get(docId);

      if (m.t === 'join' && !me) {
        const target = open(String(m.doc));
        if (!target) return send({ t: 'missing' });
        docId = String(m.doc);
        const used = [...target.clients.values()].map((c) => c.peer.color);
        const color = COLORS.find((c) => !used.includes(c)) ?? COLORS[target.clients.size % COLORS.length];
        me = { ws, alive: true, peer: { id, name: cleanName(m.name), color, sheet: '', range: null } };
        target.clients.set(id, me);
        const missed = Number.isInteger(m.rev) ? target.room.since(m.rev!) : null;
        const peers = peersOf(target);
        send(missed
          ? { t: 'catchup', you: id, entries: missed, peers }
          : { t: 'init', you: id, doc: target.room.doc, rev: target.room.rev, seen: target.room.recentIds(), peers });
        return broadcast(target, { t: 'peers', peers }, id);
      }
      if (!me || !l) return;

      if (m.t === 'ops') {
        const batch = String(m.id).slice(0, 64);
        if (!Number.isInteger(m.base) || !validOps(m.ops)) return send({ t: 'reject', id: batch, reason: 'That change was not valid' });
        const result = l.room.submit(batch, m.base, m.ops);
        if (!result) return send({ t: 'init', you: id, doc: l.room.doc, rev: l.room.rev, seen: l.room.recentIds(), peers: peersOf(l) });
        if (!result.fresh) return send({ t: 'entry', entry: result.entry });
        store.append(docId, result.entry);
        if (++l.unsaved >= SNAPSHOT_EVERY) save(l);
        return broadcast(l, { t: 'entry', entry: result.entry });
      }
      if (m.t === 'cursor') { me.peer.sheet = String(m.sheet).slice(0, 40); me.peer.range = cleanRange(m.range); }
      else if (m.t === 'rename') me.peer.name = cleanName(m.name);
      else return;
      broadcast(l, { t: 'peers', peers: peersOf(l) }, m.t === 'cursor' ? id : undefined);
    });

    ws.on('close', () => {
      const l = live.get(docId);
      if (!l || !me) return;
      l.clients.delete(id);
      if (l.clients.size) return broadcast(l, { t: 'peers', peers: peersOf(l) });
      save(l);
      live.delete(docId);
    });
  });

  function open(id: string): Live | null {
    const found = live.get(id);
    if (found) return found;
    const room = store.load(id);
    if (!room) return null;
    const l: Live = { room, clients: new Map(), unsaved: 0 };
    live.set(id, l);
    return l;
  }
  function save(l: Live) { if (l.unsaved) { store.snapshot(l.room.doc, l.room.rev); l.unsaved = 0; } }
  const peersOf = (l: Live) => [...l.clients.values()].map((c) => c.peer);
  function broadcast(l: Live, m: ServerMessage, except?: string) {
    const data = JSON.stringify(m);
    for (const [id, c] of l.clients) if (id !== except && c.ws.readyState === c.ws.OPEN) c.ws.send(data);
  }

  // Drop connections that vanished without saying goodbye.
  const heartbeat = setInterval(() => {
    for (const l of live.values()) for (const c of l.clients.values()) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }, 30000);

  function close(): Promise<void> {
    clearInterval(heartbeat);
    for (const l of live.values()) save(l);
    for (const ws of wss.clients) ws.terminate();
    live.clear();
    wss.close();
    return new Promise((done) => { http.close(() => done()); http.closeAllConnections(); });
  }
  return { http, close };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}
async function readJson(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const p of req) { size += p.length; if (size > MAX_BODY) throw new Error('Too large'); parts.push(p); }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
const cleanName = (n: unknown) => (typeof n === 'string' && n.trim().slice(0, 30)) || 'Guest';
function cleanRange(g: unknown): Range | null {
  if (typeof g !== 'object' || g === null) return null;
  const { r1, c1, r2, c2 } = g as Range;
  return [r1, c1, r2, c2].every((n) => Number.isInteger(n) && n >= 0) ? { r1, c1, r2, c2 } : null;
}

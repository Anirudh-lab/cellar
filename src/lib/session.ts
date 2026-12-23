import type { ClientMessage, Op, Peer, Range, ServerMessage } from '../../shared/types.ts';
import { Replica } from '../../shared/replica.ts';
import { isLocal, loadLocal, saveLocal, userName } from './backend.ts';

export type Status = 'connecting' | 'live' | 'offline' | 'local' | 'missing';

/** An open document: the replica plus whatever keeps it in step with storage. */
export class Session {
  replica: Replica | null = null;
  status: Status = 'connecting';
  peers: Peer[] = [];
  you = '';
  /** Last refusal or storage failure, shown to the user. */
  problem = '';
  private id: string;
  private version = 0;
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private cursor: { sheet: string; range: Range | null } | null = null;

  constructor(id: string) { this.id = id; }

  open() {
    this.closed = false;
    if (isLocal(this.id)) this.openLocal(); else this.connect();
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    if (this.status === 'local') { this.persist(); removeEventListener('pagehide', this.persist); }
    this.ws?.close();
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getVersion = () => this.version;
  private changed() { this.version++; for (const f of this.listeners) f(); }

  edit(ops: Op[]) { if (ops.length) { this.replica?.edit(ops); this.changed(); } }
  undo() { this.replica?.undo(); this.changed(); }
  redo() { this.replica?.redo(); this.changed(); }

  setCursor(sheet: string, range: Range | null) { this.cursor = { sheet, range }; this.post({ t: 'cursor', sheet, range }); }
  rename(name: string) { this.post({ t: 'rename', name }); }

  // Browser storage

  private openLocal() {
    const saved = loadLocal(this.id);
    if (!saved) { this.status = 'missing'; return this.changed(); }
    this.status = 'local';
    this.replica = new Replica(saved.doc, saved.rev, (id, base, ops) => queueMicrotask(() => {
      this.replica!.receive({ id, rev: base + 1, ops });
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.persist(), 300);
    }), () => 'local');
    addEventListener('pagehide', this.persist);
    this.changed();
  }
  private persist = () => {
    if (!this.replica) return;
    const problem = saveLocal(this.replica.view, this.replica.rev) ? '' : 'This browser’s storage is full, so recent changes are not saved.';
    if (problem !== this.problem) { this.problem = problem; this.changed(); }
  };

  // Server

  private connect() {
    const ws = new WebSocket(new URL('./ws', location.href.split('#')[0]).href.replace(/^http/, 'ws'));
    this.ws = ws;
    ws.onopen = () => this.post({ t: 'join', doc: this.id, rev: this.replica?.rev ?? null, name: userName() });
    ws.onmessage = (e) => this.handle(JSON.parse(e.data));
    ws.onclose = () => {
      if (this.closed || this.status === 'missing' || this.ws !== ws) return;
      this.status = this.replica ? 'offline' : 'connecting';
      this.peers = [];
      this.timer = setTimeout(() => this.connect(), Math.min(10000, 500 * 2 ** this.retry++));
      this.changed();
    };
  }
  private post(m: ClientMessage) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  private handle(m: ServerMessage) {
    switch (m.t) {
      case 'init':
        this.joined(m.you, m.peers);
        if (this.replica) this.replica.reset(m.doc, m.rev, m.seen);
        else this.replica = new Replica(m.doc, m.rev, (id, base, ops) => this.post({ t: 'ops', id, base, ops }), () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
        break;
      case 'catchup':
        this.joined(m.you, m.peers);
        for (const e of m.entries) this.replica?.receive(e);
        this.replica?.resend();
        break;
      case 'entry': this.replica?.receive(m.entry); break;
      case 'peers': this.peers = m.peers; break;
      case 'reject': this.replica?.reject(m.id); this.problem = m.reason; break;
      case 'missing': this.status = 'missing'; break;
    }
    this.changed();
  }
  private joined(you: string, peers: Peer[]) {
    this.you = you; this.peers = peers; this.status = 'live'; this.retry = 0;
    if (this.cursor) this.setCursor(this.cursor.sheet, this.cursor.range);
  }
}

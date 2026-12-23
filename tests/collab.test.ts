import { describe, expect, it } from 'vitest';
import type { Entry, Op } from '../shared/types.ts';
import { Room } from '../shared/room.ts';
import { Replica } from '../shared/replica.ts';
import { Engine } from '../shared/formula/engine.ts';
import { newSheet } from '../shared/ops.ts';
import { makeDoc, put, raw, read } from './helpers.ts';

/** Small seeded generator, so a failure can be replayed. */
function rng(seed: number) {
  return (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
}

/** A server and some clients, joined by queues we can stall at will. */
function network(count: number, cells = {}) {
  const room = new Room(makeDoc(cells));
  const up: { id: string; base: number; ops: Op[] }[][] = [];
  const down: Entry[][] = [];
  let ids = 0;
  const clients = Array.from({ length: count }, (_, i) => {
    up.push([]); down.push([]);
    return new Replica(structuredClone(room.doc), 0, (id, base, ops) => up[i].push(structuredClone({ id, base, ops })), () => `m${ids++}`);
  });
  const toServer = (i: number) => {
    const m = up[i].shift();
    if (!m) return;
    const { entry, fresh } = room.submit(m.id, m.base, m.ops)!;
    if (fresh) down.forEach((q) => q.push(structuredClone(entry))); else down[i].push(structuredClone(entry));
  };
  const toClient = (i: number) => { const e = down[i].shift(); if (e) clients[i].receive(e); };
  const settle = () => { while (up.some((q) => q.length) || down.some((q) => q.length)) for (let i = 0; i < count; i++) { toServer(i); toClient(i); } };
  return { room, clients, up, down, toServer, toClient, settle };
}

describe('collaboration', () => {
  it('keeps an edit on its row when someone inserts above it', () => {
    const { room, clients: [a, b], settle } = network(2, { A5: 'target' });
    a.edit([{ t: 'ins', s: 's1', axis: 'r', at: 0, n: 2 }]);
    b.edit([put('A5', 'edited')]);
    settle();
    expect(raw(room.doc, 'A7')).toBe('edited');
    expect(raw(a.view, 'A7')).toBe('edited');
    expect(raw(b.view, 'A7')).toBe('edited');
  });
  it('undoes only your own change, in its new place', () => {
    const { clients: [a, b], settle } = network(2, { A1: 'old' });
    a.edit([put('A1', 'mine')]); settle();
    b.edit([{ t: 'ins', s: 's1', axis: 'r', at: 0, n: 1 }, put('B1', 'theirs')]); settle();
    a.undo(); settle();
    expect(raw(b.view, 'A2')).toBe('old');
    expect(raw(b.view, 'B1')).toBe('theirs');
  });
  it('does not apply a change twice when it is sent again', () => {
    const { room, clients: [a], up, settle } = network(1);
    a.edit([{ t: 'ins', s: 's1', axis: 'r', at: 0, n: 1 }]);
    up[0].push(structuredClone(up[0][0]));
    settle();
    expect(room.doc.sheets[0].rows).toBe(201);
    expect(a.pending).toBe(false);
  });

  it('converges under random edits and delays (150 runs)', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const rnd = rng(seed);
      const net = network(3, { A1: '1', A2: '2', A3: '=SUM(A1:A2)', B1: '=A3*2' });
      const formulas = ['5', 'x', '=A1+1', '=SUM(A1:B4)', '=B2', null, "=Sheet2!A1"];
      for (let step = 0; step < 60; step++) {
        const i = rnd(3), c = net.clients[i], s = c.view.sheets[rnd(c.view.sheets.length)].id;
        const axis = rnd(2) ? 'r' as const : 'c' as const;
        switch (rnd(12)) {
          case 0: case 1: case 2: c.edit([{ t: 'set', s, cells: [[rnd(6), rnd(4), { v: formulas[rnd(formulas.length)] }]] }]); break;
          case 3: c.edit([{ t: 'ins', s, axis, at: rnd(5), n: 1 + rnd(2) }]); break;
          case 4: c.edit([{ t: 'del', s, axis, at: rnd(5), n: 1 + rnd(2) }]); break;
          case 5: c.undo(); break;
          case 6: c.redo(); break;
          case 7:
            if (rnd(2)) c.edit([{ t: 'addSheet', sheet: newSheet(`n${seed}-${step}`, 'Sheet2'), at: rnd(3) }]);
            else c.edit([rnd(2) ? { t: 'delSheet', s } : { t: 'renameSheet', s, name: ['Sheet2', 'Other'][rnd(2)] }]);
            break;
          default: if (rnd(2)) net.toServer(rnd(3)); else net.toClient(rnd(3));
        }
      }
      net.settle();
      const truth = new Engine(net.room.doc);
      for (const c of net.clients) {
        expect(c.pending).toBe(false);
        expect(c.view, `seed ${seed}`).toEqual(net.room.doc);
        // Incremental results must equal a calculation from scratch.
        for (const s of net.room.doc.sheets) for (const a of ['A1', 'A3', 'B1', 'B2', 'C3']) expect(read(c.engine, a, s.id)).toEqual(read(truth, a, s.id));
      }
    }
  });
});

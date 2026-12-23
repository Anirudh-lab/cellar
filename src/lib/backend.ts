import type { Doc } from '../../shared/types.ts';

/**
 * With the server running, documents live there and are shared live.
 * On static hosting (such as GitHub Pages) the app falls back to the browser's
 * own storage, so every feature except collaboration still works.
 */
export type Mode = 'server' | 'local';

let mode: Promise<Mode> | null = null;
export function detectMode(): Promise<Mode> {
  return (mode ??= fetch('./api/health', { signal: AbortSignal.timeout(4000) })
    .then(async (r) => (r.ok && (await r.json()).ok ? 'server' as const : 'local' as const))
    .catch(() => 'local' as const));
}

const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string): boolean { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* storage is blocked */ } },
};

export type NewDoc = Pick<Doc, 'title' | 'sheets'>;
export const isLocal = (id: string) => id.startsWith('local-');
export const shortId = () => Math.random().toString(36).slice(2, 10);

export async function createDoc(d: NewDoc): Promise<string> {
  if ((await detectMode()) === 'server') {
    const res = await fetch('./api/docs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: d.title, sheets: d.sheets }) });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'The server could not create the spreadsheet');
    return (await res.json()).id;
  }
  const id = `local-${shortId()}`;
  if (!saveLocal({ id, title: d.title, sheets: d.sheets }, 0)) throw new Error('This browser is not letting Cellar save files');
  return id;
}
export const saveLocal = (doc: Doc, rev: number) => store.set(`cellar:doc:${doc.id}`, JSON.stringify({ doc, rev }));
export function loadLocal(id: string): { doc: Doc; rev: number } | null {
  try { return JSON.parse(store.get(`cellar:doc:${id}`) ?? 'null'); } catch { return null; }
}

export interface Recent { id: string; title: string; at: number }
export function recents(): Recent[] {
  try { return JSON.parse(store.get('cellar:recent') ?? '[]'); } catch { return []; }
}
export function remember(id: string, title: string) {
  store.set('cellar:recent', JSON.stringify([{ id, title, at: Date.now() }, ...recents().filter((r) => r.id !== id)].slice(0, 30)));
}
/** Local files are deleted; shared ones are only removed from this list. */
export function forget(id: string) {
  store.set('cellar:recent', JSON.stringify(recents().filter((r) => r.id !== id)));
  if (isLocal(id)) store.del(`cellar:doc:${id}`);
}

const ANIMALS = ['Otter', 'Heron', 'Lynx', 'Marten', 'Puffin', 'Tapir', 'Gecko', 'Ibis', 'Loris', 'Quokka'];
export function userName(): string {
  let n = store.get('cellar:name');
  if (!n) store.set('cellar:name', (n = `Guest ${ANIMALS[Math.floor(Math.random() * ANIMALS.length)]}`));
  return n;
}
export const setUserName = (n: string) => store.set('cellar:name', n);

/**
 * IndexedDB persistence for experiments. Stores a bounded set of saves:
 * one rolling autosave per experiment (seed) plus manual saves, and keeps at
 * most MAX_SAVES records overall (oldest autosaves are evicted first).
 */
const DB = 'evolution';
const STORE = 'saves';
const SPECIMENS = 'specimens';
export const MAX_SAVES = 12;

export interface SaveMeta { id: string; name: string; preset: string; seed: string; savedAt: number; simTime: number; population: number; auto: boolean; bytes: number; version: number }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'meta.id' });
      if (!db.objectStoreNames.contains(SPECIMENS)) db.createObjectStore(SPECIMENS, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}

export async function listSaves(): Promise<SaveMeta[]> {
  try {
    const all = await tx<{ meta: SaveMeta }[]>(STORE, 'readonly', (s) => s.getAll() as IDBRequest<{ meta: SaveMeta }[]>);
    return all.map((r) => r.meta).sort((a, b) => b.savedAt - a.savedAt);
  } catch { return []; }
}

export async function putSave(state: Record<string, unknown>, name: string, auto: boolean): Promise<SaveMeta> {
  const json = JSON.stringify(state);
  const settings = state.settings as { preset: string; seed: string };
  const meta: SaveMeta = {
    id: auto ? `auto:${settings.seed}` : `manual:${Date.now()}`,
    name, preset: settings.preset, seed: settings.seed, savedAt: Date.now(),
    simTime: state.time as number, population: (state.organisms as unknown[]).length, auto, bytes: json.length,
    version: state.version as number,
  };
  await tx(STORE, 'readwrite', (s) => s.put({ meta, json }));
  await enforceLimit();
  return meta;
}

/** Saves to delete so that at most `max` remain: oldest autosaves first, then oldest manual saves. */
export function pickEvictions<T extends { auto: boolean; savedAt: number }>(metas: T[], max: number): T[] {
  if (metas.length <= max) return [];
  return metas.slice().sort((a, b) => (a.auto === b.auto ? a.savedAt - b.savedAt : a.auto ? -1 : 1)).slice(0, metas.length - max);
}

async function enforceLimit() {
  const metas = await listSaves();
  if (metas.length <= MAX_SAVES) return;
  const victims = pickEvictions(metas, MAX_SAVES);
  for (const v of victims) await deleteSave(v.id);
}

export async function loadSave(id: string): Promise<unknown> {
  const r = await tx<{ json: string } | undefined>(STORE, 'readonly', (s) => s.get(id) as IDBRequest<{ json: string } | undefined>);
  if (!r) throw new Error('Save not found.');
  try { return JSON.parse(r.json); } catch { throw new Error('Save data is corrupted (invalid JSON).'); }
}

export async function deleteSave(id: string) {
  await tx(STORE, 'readwrite', (s) => s.delete(id));
}

export async function latestSave(): Promise<SaveMeta | null> {
  const l = await listSaves();
  return l[0] ?? null;
}

// ---------------------------------------------------------- hall of specimens
export interface StoredSpecimen { id: string; name: string; savedAt: number; source: string; genome: unknown; note?: string }

export async function listSpecimens(): Promise<StoredSpecimen[]> {
  try { return (await tx<StoredSpecimen[]>(SPECIMENS, 'readonly', (s) => s.getAll() as IDBRequest<StoredSpecimen[]>)).sort((a, b) => b.savedAt - a.savedAt); } catch { return []; }
}
export async function putSpecimen(sp: StoredSpecimen) {
  await tx(SPECIMENS, 'readwrite', (s) => s.put(sp));
  const all = await listSpecimens();
  if (all.length > 200) for (const x of all.slice(200)) await tx(SPECIMENS, 'readwrite', (s) => s.delete(x.id));
}
export async function deleteSpecimen(id: string) {
  await tx(SPECIMENS, 'readwrite', (s) => s.delete(id));
}

export function downloadText(name: string, text: string, mime = 'application/json') {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function pickFile(accept = '.json'): Promise<string | null> {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = () => {
      const f = i.files?.[0];
      if (!f) return resolve(null);
      f.text().then(resolve, () => resolve(null));
    };
    i.click();
  });
}

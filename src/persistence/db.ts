/**
 * IndexedDB persistence for experiments. Stores a bounded set of saves:
 * one rolling autosave per experiment (seed) plus manual saves, and keeps at
 * most MAX_SAVES records overall (oldest autosaves are evicted first).
 */
const DB = 'evolution';
const STORE = 'saves';
const SPECIMENS = 'specimens';
const MOMENTS = 'moments';
/** Moments kept in IndexedDB across all runs (oldest evicted first). */
export const MAX_STORED_MOMENTS = 20;
export const MAX_SAVES = 12;

export interface SaveMeta { id: string; name: string; preset: string; seed: string; savedAt: number; simTime: number; population: number; auto: boolean; bytes: number; version: number }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 3);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'meta.id' });
      if (!db.objectStoreNames.contains(SPECIMENS)) db.createObjectStore(SPECIMENS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(MOMENTS)) db.createObjectStore(MOMENTS, { keyPath: 'key' });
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

/** Saves are gzip-compressed in IndexedDB where the browser supports CompressionStream (about 4x smaller). */
async function gzip(text: string): Promise<Blob | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try { return await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob(); } catch { return null; }
}
async function gunzip(b: Blob): Promise<string> {
  return new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

export async function listSaves(): Promise<SaveMeta[]> {
  try {
    const all = await tx<{ meta: SaveMeta }[]>(STORE, 'readonly', (s) => s.getAll() as IDBRequest<{ meta: SaveMeta }[]>);
    return all.map((r) => r.meta).sort((a, b) => b.savedAt - a.savedAt);
  } catch { return []; }
}

export async function putSave(state: Record<string, unknown>, name: string, auto: boolean): Promise<SaveMeta> {
  const json = JSON.stringify(state);
  const gz = await gzip(json);
  const settings = state.settings as { preset: string; seed: string };
  const meta: SaveMeta = {
    id: auto ? `auto:${settings.seed}` : `manual:${Date.now()}`,
    name, preset: settings.preset, seed: settings.seed, savedAt: Date.now(),
    simTime: state.time as number, population: (state.organisms as unknown[]).length, auto, bytes: gz ? gz.size : json.length,
    version: state.version as number,
  };
  await tx(STORE, 'readwrite', (s) => s.put(gz ? { meta, gz } : { meta, json }));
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
  const r = await tx<{ json?: string; gz?: Blob } | undefined>(STORE, 'readonly', (s) => s.get(id) as IDBRequest<{ json?: string; gz?: Blob } | undefined>);
  if (!r) throw new Error('Save not found.');
  let text: string;
  try { text = r.gz ? await gunzip(r.gz) : (r.json ?? ''); } catch { throw new Error('Save data is corrupted (could not decompress).'); }
  try { return JSON.parse(text); } catch { throw new Error('Save data is corrupted (invalid JSON).'); }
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

/** A revisitable snapshot of a run (state stored gzip-compressed where supported). */
export interface StoredMoment { key: string; run: string; t: number; label: string; kind: string; savedAt: number; gz: Blob | string }

export async function putMoment(m: StoredMoment) {
  await tx(MOMENTS, 'readwrite', (s) => s.put(m));
  const all = await tx<StoredMoment[]>(MOMENTS, 'readonly', (s) => s.getAll());
  if (all.length > MAX_STORED_MOMENTS) {
    const old = all.sort((a, b) => a.savedAt - b.savedAt).slice(0, all.length - MAX_STORED_MOMENTS);
    for (const o of old) await tx(MOMENTS, 'readwrite', (s) => s.delete(o.key));
  }
}

export async function listMoments(run: string): Promise<StoredMoment[]> {
  const all = await tx<StoredMoment[]>(MOMENTS, 'readonly', (s) => s.getAll());
  return all.filter((m) => m.run === run).sort((a, b) => a.t - b.t);
}

export async function deleteMoment(key: string) {
  await tx(MOMENTS, 'readwrite', (s) => s.delete(key));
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

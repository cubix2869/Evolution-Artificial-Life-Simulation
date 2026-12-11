import type { SimSettings } from './sim/config';
import type { Command, DetailMsg, FieldsMsg, FrameMsg, Hud, TerrainMsg, WorkerMsg } from './sim/protocol';

type Listener<T> = (v: T) => void;

/**
 * Main-thread handle on the simulation worker. Keeps the two most recent
 * frames so the renderer can interpolate between simulation states.
 */
export class SimClient {
  worker: Worker;
  prev: FrameMsg | null = null;
  cur: FrameMsg | null = null;
  prevAt = 0;
  curAt = 0;
  terrain: TerrainMsg | null = null;
  fields: FieldsMsg | null = null;
  settings: SimSettings | null = null;
  private reqId = 1;
  private pending = new Map<number, (v: unknown) => void>();
  onHud: Listener<Hud> | null = null;
  onDetail: Listener<DetailMsg> | null = null;
  onTerrain: Listener<TerrainMsg> | null = null;
  onFields: Listener<FieldsMsg> | null = null;
  onReady: Listener<SimSettings> | null = null;
  onError: Listener<string> | null = null;
  /** id -> index in prev frame, rebuilt per frame for interpolation */
  prevIndex = new Map<number, number>();

  constructor() {
    this.worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerMsg>) => this.handle(ev.data);
    this.worker.onerror = (e) => this.onError?.(`Worker error: ${e.message}`);
  }

  private handle(m: WorkerMsg) {
    switch (m.type) {
      case 'frame': {
        this.prev = this.cur;
        this.prevAt = this.curAt;
        this.cur = m;
        this.curAt = performance.now();
        this.prevIndex.clear();
        if (this.prev) {
          const c = this.prev.creatures;
          for (let i = 0; i < this.prev.count; i++) this.prevIndex.set(c[i * 12], i);
        }
        this.onHud?.(m.hud);
        break;
      }
      case 'terrain': this.terrain = m; this.onTerrain?.(m); break;
      case 'fields': this.fields = m; this.onFields?.(m); break;
      case 'detail': this.onDetail?.(m); break;
      case 'ready': this.settings = m.settings; this.prev = null; this.cur = null; this.onReady?.(m.settings); break;
      case 'error': this.onError?.(m.message); break;
      case 'reply': {
        const cb = this.pending.get(m.reqId);
        if (cb) { this.pending.delete(m.reqId); cb(m.data); }
        break;
      }
    }
  }

  send(c: Command) {
    this.worker.postMessage(c);
  }

  request<T = unknown>(c: Record<string, unknown> & { type: string }): Promise<T> {
    const reqId = this.reqId++;
    return new Promise<T>((resolve) => {
      this.pending.set(reqId, resolve as (v: unknown) => void);
      this.worker.postMessage({ ...c, reqId });
    });
  }
}

let instance: SimClient | null = null;
export function client(): SimClient {
  if (!instance) instance = new SimClient();
  return instance;
}

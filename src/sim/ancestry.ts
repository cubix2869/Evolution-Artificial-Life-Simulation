import { Genome } from './genome';
import { DeathCause } from './organism';

/**
 * ANCESTRY
 * --------
 * Lineage records are stored separately from live organism state. To keep
 * memory bounded, dead lineages without living descendants are pruned
 * (except bookmarked specimens, species founders and the most recent deaths),
 * which mirrors coalescence: every living organism keeps an unbroken chain
 * back to its founder.
 */
export interface LineageRecord {
  id: number;
  parentId: number;
  parent2Id: number;
  generation: number;
  speciesId: number;
  born: number;
  died: number;
  cause: DeathCause | null;
  segments: number;
  mass: number;
  offspring: number;
  manual: boolean;
  genome: Genome;
  /** Silhouette for tree rendering: [x,y,len,rad,angle] per segment in rest pose. */
  hue: number;
}

export class Ancestry {
  records = new Map<number, LineageRecord>();
  children = new Map<number, number[]>();
  bookmarked = new Set<number>();
  protectedIds = new Set<number>();
  limit = 3000;
  recentDeaths: number[] = [];

  add(r: LineageRecord) {
    this.records.set(r.id, r);
    if (r.parentId) {
      const c = this.children.get(r.parentId);
      if (c) c.push(r.id); else this.children.set(r.parentId, [r.id]);
      const p = this.records.get(r.parentId);
      if (p) p.offspring++;
    }
  }

  markDeath(id: number, time: number, cause: DeathCause) {
    const r = this.records.get(id);
    if (!r) return;
    r.died = time;
    r.cause = cause;
    this.recentDeaths.push(id);
    if (this.recentDeaths.length > 400) this.recentDeaths.splice(0, this.recentDeaths.length - 400);
  }

  get(id: number) { return this.records.get(id); }

  lineage(id: number): LineageRecord[] {
    const out: LineageRecord[] = [];
    let cur = this.records.get(id);
    let guard = 0;
    while (cur && guard++ < 100000) {
      out.push(cur);
      cur = cur.parentId ? this.records.get(cur.parentId) : undefined;
    }
    return out;
  }

  descendants(id: number, maxCount = 5000): number[] {
    const out: number[] = [];
    const stack = [id];
    while (stack.length && out.length < maxCount) {
      const cur = stack.pop()!;
      const ch = this.children.get(cur);
      if (!ch) continue;
      for (const c of ch) { out.push(c); stack.push(c); }
    }
    return out;
  }

  /** Remove records not needed to connect living organisms to founders. */
  prune(livingIds: Iterable<number>) {
    if (this.records.size <= this.limit) return;
    const keep = new Set<number>();
    for (const id of livingIds) {
      let cur = this.records.get(id);
      let guard = 0;
      while (cur && !keep.has(cur.id) && guard++ < 100000) {
        keep.add(cur.id);
        cur = cur.parentId ? this.records.get(cur.parentId) : undefined;
      }
    }
    for (const id of this.bookmarked) keep.add(id);
    for (const id of this.protectedIds) keep.add(id);
    for (const id of this.recentDeaths) keep.add(id);
    for (const [id] of this.records) {
      if (!keep.has(id)) {
        this.records.delete(id);
        this.children.delete(id);
      }
    }
    // drop dangling child references
    for (const [pid, ch] of this.children) {
      const f = ch.filter((c) => this.records.has(c));
      if (f.length) this.children.set(pid, f); else this.children.delete(pid);
    }
  }

  serialize() {
    return { records: Array.from(this.records.values()), bookmarked: Array.from(this.bookmarked), protectedIds: Array.from(this.protectedIds), recentDeaths: this.recentDeaths };
  }

  static deserialize(d: ReturnType<Ancestry['serialize']>): Ancestry {
    const a = new Ancestry();
    const recs = (d.records ?? []).slice().sort((x, y) => x.id - y.id);
    for (const r of recs) {
      a.records.set(r.id, r);
    }
    for (const r of recs) {
      if (r.parentId && a.records.has(r.parentId)) {
        const c = a.children.get(r.parentId);
        if (c) c.push(r.id); else a.children.set(r.parentId, [r.id]);
      }
    }
    a.bookmarked = new Set(d.bookmarked ?? []);
    a.protectedIds = new Set(d.protectedIds ?? []);
    a.recentDeaths = d.recentDeaths ?? [];
    return a;
  }
}

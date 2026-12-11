import { Genome, serializeGenome } from './genome';
import { geneticDistance } from './mutation';

/**
 * SPECIES (operational definition)
 * --------------------------------
 * Species here are genetic clusters: an organism belongs to a species if its
 * genetic distance to that species' representative genome is below a
 * threshold. This is a simulation-specific clustering, not a biological
 * species concept or a reconstructed phylogeny.
 */
export interface SpeciesRecord {
  id: number;
  name: string;
  hue: number;
  parentSpecies: number;
  founded: number;
  foundedGen: number;
  founderId: number;
  representative: Genome;
  population: number;
  peak: number;
  peakTime: number;
  totalMembers: number;
  deaths: number;
  sumLifespan: number;
  births: number;
  extinct: boolean;
  extinctAt: number;
  /** Rolling aggregates refreshed by stats */
  avgMass: number;
  avgSegments: number;
  diversity: number;
}

const ROOTS = ['Vesper', 'Aurel', 'Neris', 'Calyx', 'Orra', 'Thal', 'Ilex', 'Marin', 'Sorel', 'Peryn', 'Ondi', 'Kael', 'Lumen', 'Veyra', 'Ostra', 'Cirr', 'Halo', 'Azur', 'Brin', 'Seren', 'Tamsin', 'Erebi', 'Quill', 'Nox', 'Myra', 'Corva', 'Lyth', 'Ambra', 'Fenn', 'Iolo'];

export class SpeciesRegistry {
  list: SpeciesRecord[] = [];
  byId = new Map<number, SpeciesRecord>();
  nextId = 1;
  threshold = 0.42;

  name(id: number, parent: SpeciesRecord | null): string {
    // descendants of a species share its root name (reads as a genus-like label)
    const root = parent ? parent.name.split('-')[0] : ROOTS[(id * 7) % ROOTS.length];
    return `${root}-${String(id).padStart(2, '0')}`;
  }

  create(g: Genome, orgId: number, time: number, parent: SpeciesRecord | null): SpeciesRecord {
    const id = this.nextId++;
    const hue = parent ? (parent.hue + (id % 2 ? 1 : -1) * (18 + (id % 3) * 8) + 360) % 360 : g.look.hue;
    const rec: SpeciesRecord = {
      id, name: this.name(id, parent), hue, parentSpecies: parent ? parent.id : 0,
      founded: time, foundedGen: g.generation, founderId: orgId,
      representative: serializeGenome(g), population: 0, peak: 0, peakTime: time,
      totalMembers: 0, deaths: 0, sumLifespan: 0, births: 0, extinct: false, extinctAt: -1,
      avgMass: 0, avgSegments: g.segments.length, diversity: 0,
    };
    this.list.push(rec);
    this.byId.set(id, rec);
    return rec;
  }

  /**
   * Assign a genome to a species: parent's species first (stability), then any
   * living species, otherwise found a new one.
   */
  classify(g: Genome, orgId: number, parentSpecies: number, time: number): SpeciesRecord {
    const ps = this.byId.get(parentSpecies);
    if (ps && geneticDistance(g, ps.representative) < this.threshold) return ps;
    let best: SpeciesRecord | null = null;
    let bestD = this.threshold;
    for (const s of this.list) {
      if (s.extinct || s === ps) continue;
      const d = geneticDistance(g, s.representative);
      if (d < bestD) { bestD = d; best = s; }
    }
    if (best) return best;
    return this.create(g, orgId, time, ps ?? null);
  }

  join(s: SpeciesRecord, time: number) {
    s.population++;
    s.totalMembers++;
    s.births++;
    if (s.extinct) { s.extinct = false; s.extinctAt = -1; }
    if (s.population > s.peak) { s.peak = s.population; s.peakTime = time; }
  }

  leave(id: number, lifespan: number, time: number) {
    const s = this.byId.get(id);
    if (!s) return;
    s.population = Math.max(0, s.population - 1);
    s.deaths++;
    s.sumLifespan += lifespan;
    if (s.population === 0) { s.extinct = true; s.extinctAt = time; }
  }

  living(): SpeciesRecord[] {
    return this.list.filter((s) => !s.extinct && s.population > 0);
  }

  serialize() {
    return { list: this.list, nextId: this.nextId, threshold: this.threshold };
  }

  static deserialize(d: ReturnType<SpeciesRegistry['serialize']>): SpeciesRegistry {
    const r = new SpeciesRegistry();
    r.list = d.list;
    r.nextId = d.nextId;
    r.threshold = d.threshold ?? 0.42;
    for (const s of r.list) r.byId.set(s.id, s);
    return r;
  }
}

export function speciesColor(hue: number, alpha = 1): string {
  return `hsla(${hue.toFixed(0)}, 32%, 64%, ${alpha})`;
}

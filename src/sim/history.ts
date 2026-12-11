/**
 * Bounded time-series storage. When capacity is reached, adjacent samples are
 * averaged pairwise and the sampling interval doubles, so memory stays fixed
 * while the full experiment duration remains represented.
 */
export const SERIES_KEYS = [
  'population', 'births', 'deaths', 'species', 'avgEnergy', 'avgAge', 'avgMass', 'avgSegments',
  'avgHidden', 'avgConnections', 'avgSpeed', 'avgEffort', 'plant', 'meat', 'temperature', 'avgStress',
  'diversity', 'mutations', 'avgSensor', 'avgDiet', 'efficiency', 'maxGen', 'light',
  'dStarvation', 'dStress', 'dToxicity', 'dPredation', 'dAge',
  'planVermiform', 'planRadial', 'planBilateral', 'planAsymmetric', 'avgBirthSize', 'avgTempOpt', 'avgTempTol',
] as const;
export type SeriesKey = typeof SERIES_KEYS[number];

export const SERIES_INFO: Record<SeriesKey, { label: string; unit: string; group: string }> = {
  population: { label: 'Population', unit: 'organisms', group: 'Population' },
  births: { label: 'Birth rate', unit: '/s', group: 'Population' },
  deaths: { label: 'Death rate', unit: '/s', group: 'Population' },
  species: { label: 'Living species', unit: 'clusters', group: 'Population' },
  avgEnergy: { label: 'Mean energy reserve', unit: '% capacity', group: 'Population' },
  avgAge: { label: 'Mean age', unit: 's', group: 'Population' },
  maxGen: { label: 'Highest generation', unit: 'gen', group: 'Population' },
  avgMass: { label: 'Mean body mass', unit: 'mass', group: 'Physical' },
  avgSegments: { label: 'Mean segment count', unit: 'segments', group: 'Physical' },
  avgSpeed: { label: 'Mean locomotion speed', unit: 'u/s', group: 'Physical' },
  avgEffort: { label: 'Mean actuator effort', unit: '0–1', group: 'Physical' },
  efficiency: { label: 'Energy per distance', unit: 'E/u', group: 'Physical' },
  plant: { label: 'Plant biomass', unit: 'E', group: 'Environment' },
  meat: { label: 'Carrion biomass', unit: 'E', group: 'Environment' },
  temperature: { label: 'Mean temperature', unit: 'norm.', group: 'Environment' },
  avgStress: { label: 'Mean thermal stress', unit: 'E/s', group: 'Environment' },
  light: { label: 'Daylight', unit: '0–1', group: 'Environment' },
  avgHidden: { label: 'Mean hidden neurons', unit: 'neurons', group: 'Genetic' },
  avgConnections: { label: 'Mean neural connections', unit: 'conns', group: 'Genetic' },
  diversity: { label: 'Genetic diversity', unit: 'mean dist.', group: 'Genetic' },
  mutations: { label: 'Mutations per birth', unit: 'count', group: 'Genetic' },
  avgSensor: { label: 'Mean sensor range', unit: 'u', group: 'Genetic' },
  avgDiet: { label: 'Mean carnivory', unit: '0–1', group: 'Genetic' },
  dStarvation: { label: 'Deaths: starvation', unit: '/s', group: 'Mortality' },
  dStress: { label: 'Deaths: env. stress', unit: '/s', group: 'Mortality' },
  dToxicity: { label: 'Deaths: toxicity', unit: '/s', group: 'Mortality' },
  dPredation: { label: 'Deaths: predation', unit: '/s', group: 'Mortality' },
  dAge: { label: 'Deaths: age', unit: '/s', group: 'Mortality' },
  planVermiform: { label: 'Vermiform', unit: 'organisms', group: 'Species' },
  planRadial: { label: 'Radial', unit: 'organisms', group: 'Species' },
  planBilateral: { label: 'Bilateral', unit: 'organisms', group: 'Species' },
  planAsymmetric: { label: 'Asymmetric', unit: 'organisms', group: 'Species' },
  avgBirthSize: { label: 'Mean birth size', unit: '× adult', group: 'Physical' },
  avgTempOpt: { label: 'Mean preferred temperature', unit: 'norm.', group: 'Genetic' },
  avgTempTol: { label: 'Mean temperature tolerance', unit: 'norm.', group: 'Genetic' },
};

export class History {
  capacity: number;
  interval: number;
  t: number[] = [];
  data: Record<string, number[]> = {};
  /** Sparse per-sample species populations. */
  species: Record<number, number>[] = [];
  private acc: Record<string, number> = {};
  private accN = 0;
  private accSpecies: Record<number, number> = {};
  private lastSample = 0;

  constructor(capacity = 1200, interval = 1) {
    this.capacity = capacity;
    this.interval = interval;
    for (const k of SERIES_KEYS) this.data[k] = [];
  }

  /** Feed a per-second measurement; it is aggregated to the current interval. */
  push(time: number, values: Record<string, number>, species: Record<number, number>) {
    for (const k in values) this.acc[k] = (this.acc[k] ?? 0) + values[k];
    for (const k in species) this.accSpecies[+k] = (this.accSpecies[+k] ?? 0) + species[+k];
    this.accN++;
    if (time - this.lastSample + 1e-6 < this.interval && this.t.length > 0) return;
    this.lastSample = time;
    this.t.push(time);
    for (const k of SERIES_KEYS) this.data[k].push(this.accN ? (this.acc[k] ?? 0) / this.accN : 0);
    const sp: Record<number, number> = {};
    for (const k in this.accSpecies) sp[+k] = this.accSpecies[+k] / this.accN;
    this.species.push(sp);
    this.acc = {};
    this.accSpecies = {};
    this.accN = 0;
    if (this.t.length >= this.capacity) this.compact();
  }

  private compact() {
    const half = (a: number[]) => { const o: number[] = []; for (let i = 0; i + 1 < a.length; i += 2) o.push((a[i] + a[i + 1]) / 2); if (a.length % 2) o.push(a[a.length - 1]); return o; };
    this.t = (() => { const o: number[] = []; for (let i = 0; i + 1 < this.t.length; i += 2) o.push(this.t[i + 1]); if (this.t.length % 2) o.push(this.t[this.t.length - 1]); return o; })();
    for (const k of SERIES_KEYS) this.data[k] = half(this.data[k]);
    const sp: Record<number, number>[] = [];
    for (let i = 0; i < this.species.length; i += 2) {
      const a = this.species[i], b = this.species[i + 1] ?? a;
      const m: Record<number, number> = {};
      for (const k in a) m[+k] = (a[+k] + (b[+k] ?? 0)) / 2;
      for (const k in b) if (!(k in a)) m[+k] = b[+k] / 2;
      sp.push(m);
    }
    this.species = sp;
    this.interval *= 2;
  }

  serialize() {
    return { capacity: this.capacity, interval: this.interval, t: this.t, data: this.data, species: this.species, lastSample: this.lastSample };
  }

  static deserialize(d: ReturnType<History['serialize']>): History {
    const h = new History(d.capacity, d.interval);
    h.t = d.t; h.species = d.species ?? []; h.lastSample = d.lastSample ?? 0;
    for (const k of SERIES_KEYS) h.data[k] = d.data[k] ?? new Array(h.t.length).fill(0);
    return h;
  }

  toCSV(): string {
    const head = ['time', ...SERIES_KEYS];
    const rows = [head.join(',')];
    for (let i = 0; i < this.t.length; i++) {
      rows.push([this.t[i].toFixed(1), ...SERIES_KEYS.map((k) => +this.data[k][i].toFixed(4))].join(','));
    }
    return rows.join('\n');
  }
}

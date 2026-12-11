import { Rng } from './rng';
import { clamp, wrapAngle } from './math';

/**
 * GENOME
 * ------
 * A genome fully specifies an organism's anatomy (segment tree + joints),
 * its neural controller (labelled recurrent network) and its biological
 * parameters. Bodies and brains are *derived* from the genome, never the
 * other way round.
 */

export type Architecture = 'vermiform' | 'radial' | 'bilateral' | 'asymmetric';
export const ARCHITECTURES: Architecture[] = ['vermiform', 'radial', 'bilateral', 'asymmetric'];

export interface SegmentGene {
  /** Stable innovation id, inherited unchanged. */
  id: number;
  /** Index of parent segment in the genome's segment list (-1 for the root). */
  parent: number;
  /** Attachment point along the parent's axis, -1 (tail) .. +1 (head). */
  attach: number;
  /** Rest angle of this segment relative to its parent's direction. */
  restAngle: number;
  length: number;
  radius: number;
  density: number;
  /** Joint half-range (radians). */
  range: number;
  /** Max motor torque, relative. */
  strength: number;
  /** Proportional gain, relative. */
  stiffness: number;
  /** Ratio of lateral to longitudinal ground resistance. */
  aniso: number;
  /** Id of the segment this one mirrors (bilateral symmetry), or -1. */
  mirrorOf: number;
}

export interface BrainGene {
  hiddenIds: number[];
  inLabels: string[];
  outLabels: string[];
  /** hidden x inputs, row-major */
  wIn: number[];
  /** hidden x hidden */
  wRec: number[];
  bH: number[];
  /** outputs x hidden */
  wOut: number[];
  bO: number[];
  /** 0/1 enable mask for wIn (structural connection mutations). */
  mIn: number[];
  /** 0/1 enable mask for wRec */
  mRec: number[];
}

export interface BioGenes {
  metabolism: number;
  storage: number;
  tempOpt: number;
  tempTol: number;
  reproThreshold: number;
  offspringInvest: number;
  maturity: number;
  lifespan: number;
  feedEff: number;
  diet: number;
  sensorRange: number;
  fov: number;
  chemSense: number;
  oscFreq: number;
  defense: number;
  toxResist: number;
}

export interface AppearanceGenes {
  hue: number;
  sat: number;
  light: number;
  pattern: number;
  translucency: number;
}

export interface MutationRecord {
  gene: string;
  delta: number;
  kind: 'param' | 'structural' | 'major';
  note?: string;
}

export interface Genome {
  id: number;
  parentIds: number[];
  generation: number;
  architecture: Architecture;
  segments: SegmentGene[];
  brain: BrainGene;
  bio: BioGenes;
  look: AppearanceGenes;
  /** Mutations applied when this genome was created from its parent(s). */
  mutations: MutationRecord[];
  /** True if edited or spawned by the user. */
  engineered?: boolean;
  /**
   * Linear size at birth relative to the adult (developmental growth only).
   * Absent means DEFAULT_BIRTH_SIZE. Kept outside `bio` so that runs without
   * developmental growth are unaffected (it is not mutated, crossed over or
   * counted in genetic distance unless development is on).
   */
  birthSize?: number;
  /** Innovation counter source (per experiment, kept on genome for portability). */
}

export const LIMITS = {
  maxSegments: 10,
  minSegments: 2,
  length: [4, 22] as const,
  radius: [1.6, 7] as const,
  density: [0.6, 1.6] as const,
  range: [0.15, 1.4] as const,
  strength: [0.1, 1] as const,
  stiffness: [0.2, 1] as const,
  aniso: [1, 24] as const,
  hidden: [3, 24] as const,
  weight: 4,
};

export const BIO_RANGES: Record<keyof BioGenes, [number, number]> = {
  metabolism: [0.6, 1.6],
  storage: [0.6, 1.6],
  tempOpt: [-1, 1],
  tempTol: [0.1, 0.7],
  reproThreshold: [0.35, 0.95],
  offspringInvest: [0.12, 0.55],
  maturity: [8, 60],
  lifespan: [120, 700],
  feedEff: [0.4, 1],
  diet: [0, 1],
  sensorRange: [30, 170],
  fov: [0.6, 2.8],
  chemSense: [0, 1],
  oscFreq: [0.2, 3.5],
  defense: [0, 1],
  toxResist: [0, 1],
};

/** Base (morphology-independent) neural inputs. */
export const BASE_INPUTS = [
  'energy', 'health', 'age', 'speed', 'spin',
  'oscA', 'oscB',
  'foodL', 'foodC', 'foodR',
  'orgL', 'orgC', 'orgR', 'kin', 'size',
  'chemL', 'chemR', 'scent',
  'temp', 'terrain', 'toxin',
  'touchH', 'touchB', 'light',
] as const;

export const BASE_OUTPUTS = ['feed', 'repro', 'signal', 'effort'] as const;

export const INPUT_DESCRIPTIONS: Record<string, string> = {
  energy: 'Energy reserve (normalised)',
  health: 'Physical integrity',
  age: 'Age relative to genetic lifespan',
  speed: 'Forward speed of head segment',
  spin: 'Angular velocity of head segment',
  oscA: 'Internal oscillator (sine)',
  oscB: 'Internal oscillator (cosine)',
  foodL: 'Vision: food, left sector',
  foodC: 'Vision: food, centre sector',
  foodR: 'Vision: food, right sector',
  orgL: 'Vision: organism, left sector',
  orgC: 'Vision: organism, centre sector',
  orgR: 'Vision: organism, right sector',
  kin: 'Genetic similarity of nearest visible organism',
  size: 'Relative size of nearest visible organism',
  chemL: 'Chemical gradient, left antenna',
  chemR: 'Chemical gradient, right antenna',
  scent: 'Signal chemical at head',
  temp: 'Temperature deviation from preferred',
  terrain: 'Local terrain resistance',
  toxin: 'Local toxicity',
  touchH: 'Contact pressure at head',
  touchB: 'Contact pressure on body',
  light: 'Ambient light',
};

export const OUTPUT_DESCRIPTIONS: Record<string, string> = {
  feed: 'Feeding actuator (mouth)',
  repro: 'Reproductive readiness',
  signal: 'Signal chemical emission',
  effort: 'Global motor effort',
};

export function jointInLabel(segId: number): string {
  return `a${segId}`;
}
export function jointOutLabel(segId: number): string {
  return `m${segId}`;
}

/** Counter for genome ids and segment innovation ids. Owned by the simulation. */
export interface IdSource {
  nextGenomeId(): number;
  nextInnovation(): number;
  nextNeuronId(): number;
}

export class SimpleIdSource implements IdSource {
  genome = 1;
  innovation = 1;
  neuron = 1;
  nextGenomeId() { return this.genome++; }
  nextInnovation() { return this.innovation++; }
  nextNeuronId() { return this.neuron++; }
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

function seg(ids: IdSource, rng: Rng, parent: number, attach: number, restAngle: number, length: number, radius: number): SegmentGene {
  return {
    id: ids.nextInnovation(),
    parent,
    attach,
    restAngle,
    length,
    radius,
    density: rng.range(0.9, 1.1),
    range: rng.range(0.5, 0.9),
    strength: rng.range(0.4, 0.8),
    stiffness: rng.range(0.4, 0.8),
    aniso: rng.range(4, 10),
    mirrorOf: -1,
  };
}

export function randomMorphology(arch: Architecture, rng: Rng, ids: IdSource): SegmentGene[] {
  const s: SegmentGene[] = [];
  const rootLen = rng.range(8, 13);
  const rootRad = rng.range(3.6, 5.5);
  s.push(seg(ids, rng, -1, 0, 0, rootLen, rootRad));
  switch (arch) {
    case 'vermiform': {
      const n = rng.int(3, 6);
      let len = rng.range(7, 11);
      let rad = rootRad * 0.9;
      for (let i = 0; i < n; i++) {
        const parent = s.length - 1;
        const first = i === 0;
        s.push(seg(ids, rng, parent, first ? -1 : 1, first ? Math.PI : 0, len, rad));
        len *= rng.range(0.85, 1.0);
        rad = Math.max(1.8, rad * rng.range(0.82, 0.95));
      }
      break;
    }
    case 'radial': {
      const n = rng.int(3, 5);
      const off = rng.range(0, Math.PI * 2);
      const len = rng.range(8, 13);
      for (let i = 0; i < n; i++) {
        const a = wrapAngle(off + (i / n) * Math.PI * 2);
        s.push(seg(ids, rng, 0, 0, a, len, rng.range(2, 3)));
      }
      // occasional second-order limb segment
      if (rng.chance(0.4)) {
        const p = rng.int(1, s.length - 1);
        s.push(seg(ids, rng, p, 1, rng.range(-0.6, 0.6), len * 0.7, 1.9));
      }
      break;
    }
    case 'bilateral': {
      // optional thorax segment then paired limbs
      const hasThorax = rng.chance(0.6);
      if (hasThorax) s.push(seg(ids, rng, 0, -1, Math.PI, rootLen * 0.9, rootRad * 0.9));
      const pairs = rng.int(1, hasThorax ? 2 : 2);
      const len = rng.range(9, 15);
      for (let p = 0; p < pairs; p++) {
        const host = hasThorax && p === 1 ? 1 : 0;
        const attach = rng.range(-0.4, 0.6);
        const ang = rng.range(1.0, 2.0);
        const left = seg(ids, rng, host, attach, ang, len, rng.range(1.8, 2.8));
        s.push(left);
        const right: SegmentGene = { ...left, id: ids.nextInnovation(), restAngle: -ang, mirrorOf: left.id };
        s.push(right);
      }
      break;
    }
    case 'asymmetric': {
      const n = rng.int(2, 5);
      for (let i = 0; i < n; i++) {
        const parent = rng.int(0, s.length - 1);
        s.push(seg(ids, rng, parent, rng.range(-1, 1), rng.range(-Math.PI, Math.PI), rng.range(6, 15), rng.range(1.8, 4)));
      }
      break;
    }
  }
  return s;
}

/** `tempCentre` centres the preferred temperature on the climate the organism is seeded into. */
export function randomBio(rng: Rng, opts: { dietBias?: number; tempCentre?: number } = {}): BioGenes {
  return {
    metabolism: rng.range(0.85, 1.15),
    storage: rng.range(0.85, 1.15),
    tempOpt: clamp((opts.tempCentre ?? 0) + rng.range(-0.3, 0.3), -1, 1),
    tempTol: rng.range(0.25, 0.45),
    reproThreshold: rng.range(0.6, 0.85),
    offspringInvest: rng.range(0.3, 0.45),
    maturity: rng.range(8, 20),
    lifespan: rng.range(250, 420),
    feedEff: rng.range(0.6, 0.85),
    diet: clamp((opts.dietBias ?? 0.05) + rng.range(0, 0.15), 0, 1),
    sensorRange: rng.range(60, 110),
    fov: rng.range(1.2, 2.0),
    chemSense: rng.range(0.3, 0.7),
    oscFreq: rng.range(0.5, 1.8),
    defense: rng.range(0, 0.2),
    toxResist: rng.range(0, 0.2),
  };
}

export function randomLook(rng: Rng, arch: Architecture): AppearanceGenes {
  const baseHue = { vermiform: 160, radial: 35, bilateral: 200, asymmetric: 285 }[arch];
  return {
    hue: (baseHue + rng.range(-25, 25) + 360) % 360,
    sat: rng.range(0.18, 0.38),
    light: rng.range(0.55, 0.7),
    pattern: rng.next(),
    translucency: rng.range(0.25, 0.55),
  };
}

export function requiredLabels(segments: SegmentGene[]): { inLabels: string[]; outLabels: string[] } {
  const inLabels: string[] = [...BASE_INPUTS];
  const outLabels: string[] = [];
  for (let i = 1; i < segments.length; i++) {
    inLabels.push(jointInLabel(segments[i].id));
    outLabels.push(jointOutLabel(segments[i].id));
  }
  outLabels.push(...BASE_OUTPUTS);
  return { inLabels, outLabels };
}

export function randomBrain(segments: SegmentGene[], rng: Rng, ids: IdSource, hidden = 10): BrainGene {
  const { inLabels, outLabels } = requiredLabels(segments);
  const H = hidden;
  const NI = inLabels.length;
  const NO = outLabels.length;
  const b: BrainGene = {
    hiddenIds: Array.from({ length: H }, () => ids.nextNeuronId()),
    inLabels,
    outLabels,
    wIn: new Array(H * NI),
    wRec: new Array(H * H),
    bH: new Array(H),
    wOut: new Array(NO * H),
    bO: new Array(NO),
    mIn: new Array(H * NI),
    mRec: new Array(H * H),
  };
  const sIn = 1.6 / Math.sqrt(NI * 0.5);
  for (let i = 0; i < H * NI; i++) {
    const en = rng.chance(0.5) ? 1 : 0;
    b.mIn[i] = en;
    b.wIn[i] = rng.gauss() * sIn;
  }
  // Oscillator inputs are wired densely so that rhythmic motor patterns are
  // reachable from the start (a central-pattern-generator-like prior).
  const oa = inLabels.indexOf('oscA');
  const ob = inLabels.indexOf('oscB');
  for (let h = 0; h < H; h++) {
    if (rng.chance(0.8)) { b.mIn[h * NI + oa] = 1; b.wIn[h * NI + oa] = rng.gauss() * 1.4; }
    if (rng.chance(0.8)) { b.mIn[h * NI + ob] = 1; b.wIn[h * NI + ob] = rng.gauss() * 1.4; }
  }
  for (let i = 0; i < H * H; i++) {
    b.mRec[i] = rng.chance(0.2) ? 1 : 0;
    b.wRec[i] = rng.gauss() * 0.4;
  }
  for (let i = 0; i < H; i++) b.bH[i] = rng.gauss() * 0.2;
  const sOut = 1.8 / Math.sqrt(H);
  for (let i = 0; i < NO * H; i++) b.wOut[i] = rng.gauss() * sOut;
  for (let i = 0; i < NO; i++) b.bO[i] = rng.gauss() * 0.2;
  // Gentle priors: mild positive bias on feeding and effort so primitive
  // organisms are not inert. Evolution can override these freely.
  b.bO[outLabels.indexOf('feed')] = 0.5;
  b.bO[outLabels.indexOf('effort')] = 0.3;
  b.bO[outLabels.indexOf('repro')] = 0.5;
  return b;
}

export function randomGenome(arch: Architecture, rng: Rng, ids: IdSource, opts: { dietBias?: number; tempCentre?: number } = {}): Genome {
  const segments = randomMorphology(arch, rng, ids);
  // Founders of every body plan start in the same size range, so no plan gets an
  // arbitrary head start from its template (larger bodies store more energy per
  // unit of basal metabolism and win the first famine).
  const target = rng.range(5, 8);
  let m = 0;
  for (const s of segments) m += segmentMass(s);
  const f = Math.sqrt(target / m);
  for (const s of segments) {
    s.length = Math.min(LIMITS.length[1], Math.max(LIMITS.length[0], s.length * f));
    s.radius = Math.min(LIMITS.radius[1], Math.max(LIMITS.radius[0], s.radius * f));
  }
  const g: Genome = {
    id: ids.nextGenomeId(),
    parentIds: [],
    generation: 0,
    architecture: arch,
    segments,
    brain: randomBrain(segments, rng, ids, rng.int(8, 12)),
    bio: randomBio(rng, opts),
    look: randomLook(rng, arch),
    mutations: [],
  };
  validateGenome(g, rng, ids);
  return g;
}

// ---------------------------------------------------------------------------
// Brain/body label synchronisation
// ---------------------------------------------------------------------------

/**
 * Rebuild brain matrices so their labels match the current morphology.
 * Weights for labels that persist are copied; new labels receive small
 * random weights (disabled by default for inputs).
 */
export function syncBrain(brain: BrainGene, segments: SegmentGene[], rng: Rng): void {
  const { inLabels, outLabels } = requiredLabels(segments);
  const same = inLabels.length === brain.inLabels.length && outLabels.length === brain.outLabels.length &&
    inLabels.every((l, i) => brain.inLabels[i] === l) && outLabels.every((l, i) => brain.outLabels[i] === l);
  if (same) return;
  const H = brain.hiddenIds.length;
  const oldNI = brain.inLabels.length;
  const inIdx = new Map(brain.inLabels.map((l, i) => [l, i]));
  const outIdx = new Map(brain.outLabels.map((l, i) => [l, i]));
  const NI = inLabels.length;
  const NO = outLabels.length;
  const wIn = new Array(H * NI);
  const mIn = new Array(H * NI);
  for (let h = 0; h < H; h++) {
    for (let i = 0; i < NI; i++) {
      const oi = inIdx.get(inLabels[i]);
      if (oi !== undefined) {
        wIn[h * NI + i] = brain.wIn[h * oldNI + oi];
        mIn[h * NI + i] = brain.mIn[h * oldNI + oi];
      } else {
        wIn[h * NI + i] = rng.gauss() * 0.5;
        mIn[h * NI + i] = rng.chance(0.4) ? 1 : 0;
      }
    }
  }
  const wOut = new Array(NO * H);
  const bO = new Array(NO);
  for (let o = 0; o < NO; o++) {
    const oo = outIdx.get(outLabels[o]);
    for (let h = 0; h < H; h++) {
      wOut[o * H + h] = oo !== undefined ? brain.wOut[oo * H + h] : rng.gauss() * 0.5;
    }
    bO[o] = oo !== undefined ? brain.bO[oo] : 0;
  }
  brain.inLabels = inLabels;
  brain.outLabels = outLabels;
  brain.wIn = wIn;
  brain.mIn = mIn;
  brain.wOut = wOut;
  brain.bO = bO;
}

// ---------------------------------------------------------------------------
// Validation / repair
// ---------------------------------------------------------------------------

function fix(v: number, lo: number, hi: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return clamp(v, lo, hi);
}

/**
 * Ensure a genome describes a mechanically and computationally valid organism.
 * Repairs (clamps / drops) rather than rejects, and returns a list of repairs.
 */
export function validateGenome(g: Genome, rng: Rng, ids: IdSource): string[] {
  const repairs: string[] = [];
  // Segment tree: root first, parents precede children.
  if (g.segments.length === 0) {
    g.segments = randomMorphology(g.architecture, rng, ids);
    repairs.push('empty morphology regenerated');
  }
  g.segments[0].parent = -1;
  for (let i = 1; i < g.segments.length; i++) {
    const s = g.segments[i];
    if (!(s.parent >= 0 && s.parent < i)) {
      s.parent = 0;
      repairs.push(`segment ${s.id} reparented`);
    }
  }
  if (g.segments.length > LIMITS.maxSegments) {
    g.segments = pruneSegments(g.segments, LIMITS.maxSegments);
    repairs.push('excess segments pruned');
  }
  for (const s of g.segments) {
    s.length = fix(s.length, LIMITS.length[0], LIMITS.length[1], 8);
    s.radius = fix(s.radius, LIMITS.radius[0], Math.min(LIMITS.radius[1], s.length * 0.75), 2);
    s.density = fix(s.density, LIMITS.density[0], LIMITS.density[1], 1);
    s.range = fix(s.range, LIMITS.range[0], LIMITS.range[1], 0.6);
    s.strength = fix(s.strength, LIMITS.strength[0], LIMITS.strength[1], 0.5);
    s.stiffness = fix(s.stiffness, LIMITS.stiffness[0], LIMITS.stiffness[1], 0.5);
    s.aniso = fix(s.aniso, LIMITS.aniso[0], LIMITS.aniso[1], 4);
    s.attach = fix(s.attach, -1, 1, 0);
    s.restAngle = Number.isFinite(s.restAngle) ? wrapAngle(s.restAngle) : 0;
  }
  // Mirror links must reference an existing segment
  const idSet = new Set(g.segments.map((s) => s.id));
  for (const s of g.segments) if (s.mirrorOf !== -1 && !idSet.has(s.mirrorOf)) s.mirrorOf = -1;

  for (const k of Object.keys(BIO_RANGES) as (keyof BioGenes)[]) {
    const [lo, hi] = BIO_RANGES[k];
    const v = g.bio[k];
    const nv = fix(v, lo, hi, (lo + hi) / 2);
    if (nv !== v) g.bio[k] = nv;
  }
  if (g.birthSize !== undefined) g.birthSize = fix(g.birthSize, BIRTH_SIZE_RANGE[0], BIRTH_SIZE_RANGE[1], DEFAULT_BIRTH_SIZE);
  g.look.hue = ((Number.isFinite(g.look.hue) ? g.look.hue : 0) % 360 + 360) % 360;
  g.look.sat = fix(g.look.sat, 0.08, 0.5, 0.25);
  g.look.light = fix(g.look.light, 0.4, 0.8, 0.6);
  g.look.pattern = fix(g.look.pattern, 0, 1, 0.5);
  g.look.translucency = fix(g.look.translucency, 0.1, 0.8, 0.4);

  // Brain
  const b = g.brain;
  if (b.hiddenIds.length < LIMITS.hidden[0]) {
    while (b.hiddenIds.length < LIMITS.hidden[0]) addHiddenNeuron(b, rng, ids);
    repairs.push('hidden layer padded');
  }
  syncBrain(b, g.segments, rng);
  const W = LIMITS.weight;
  const clampArr = (a: number[]) => { for (let i = 0; i < a.length; i++) a[i] = fix(a[i], -W, W, 0); };
  clampArr(b.wIn); clampArr(b.wRec); clampArr(b.bH); clampArr(b.wOut); clampArr(b.bO);
  for (let i = 0; i < b.mIn.length; i++) b.mIn[i] = b.mIn[i] ? 1 : 0;
  for (let i = 0; i < b.mRec.length; i++) b.mRec[i] = b.mRec[i] ? 1 : 0;
  return repairs;
}

/** Remove segments (terminal first) until count <= max, keeping indices consistent. */
export function pruneSegments(segments: SegmentGene[], max: number): SegmentGene[] {
  let list = segments.slice();
  while (list.length > max) {
    // find a leaf (no children), prefer the last one
    const hasChild = new Set(list.map((s) => s.parent));
    let leaf = -1;
    for (let i = list.length - 1; i > 0; i--) if (!hasChild.has(i)) { leaf = i; break; }
    if (leaf < 0) break;
    list = removeSegmentAt(list, leaf);
  }
  return list;
}

/** Remove a leaf segment and re-index parent pointers. */
export function removeSegmentAt(segments: SegmentGene[], idx: number): SegmentGene[] {
  const removedId = segments[idx].id;
  const out = segments.filter((_, i) => i !== idx).map((s) => ({ ...s }));
  for (const s of out) {
    if (s.parent > idx) s.parent -= 1;
    else if (s.parent === idx) s.parent = 0; // should not happen for leaves
    if (s.mirrorOf === removedId) s.mirrorOf = -1;
  }
  return out;
}

export function addHiddenNeuron(b: BrainGene, rng: Rng, ids: IdSource): void {
  const H = b.hiddenIds.length;
  const NI = b.inLabels.length;
  const NO = b.outLabels.length;
  const H2 = H + 1;
  const wIn = b.wIn.concat(Array.from({ length: NI }, () => rng.gauss() * 0.5));
  const mIn = b.mIn.concat(Array.from({ length: NI }, () => (rng.chance(0.3) ? 1 : 0)));
  const wRec = new Array(H2 * H2).fill(0);
  const mRec = new Array(H2 * H2).fill(0);
  for (let i = 0; i < H; i++) for (let j = 0; j < H; j++) {
    wRec[i * H2 + j] = b.wRec[i * H + j];
    mRec[i * H2 + j] = b.mRec[i * H + j];
  }
  for (let j = 0; j < H2; j++) { wRec[H * H2 + j] = rng.gauss() * 0.3; wRec[j * H2 + H] = rng.gauss() * 0.3; }
  const wOut = new Array(NO * H2);
  for (let o = 0; o < NO; o++) {
    for (let h = 0; h < H; h++) wOut[o * H2 + h] = b.wOut[o * H + h];
    // new neuron starts with a near-silent output so it doesn't disrupt behaviour
    wOut[o * H2 + H] = rng.gauss() * 0.1;
  }
  b.hiddenIds = b.hiddenIds.concat(ids.nextNeuronId());
  b.wIn = wIn; b.mIn = mIn; b.wRec = wRec; b.mRec = mRec; b.wOut = wOut;
  b.bH = b.bH.concat(0);
}

export function removeHiddenNeuron(b: BrainGene, k: number): void {
  const H = b.hiddenIds.length;
  if (H <= LIMITS.hidden[0]) return;
  const NI = b.inLabels.length;
  const NO = b.outLabels.length;
  const H2 = H - 1;
  const wIn: number[] = [];
  const mIn: number[] = [];
  for (let h = 0; h < H; h++) {
    if (h === k) continue;
    for (let i = 0; i < NI; i++) { wIn.push(b.wIn[h * NI + i]); mIn.push(b.mIn[h * NI + i]); }
  }
  const wRec: number[] = [];
  const mRec: number[] = [];
  for (let i = 0; i < H; i++) {
    if (i === k) continue;
    for (let j = 0; j < H; j++) {
      if (j === k) continue;
      wRec.push(b.wRec[i * H + j]);
      mRec.push(b.mRec[i * H + j]);
    }
  }
  const wOut: number[] = [];
  for (let o = 0; o < NO; o++) for (let h = 0; h < H; h++) if (h !== k) wOut.push(b.wOut[o * H + h]);
  b.hiddenIds = b.hiddenIds.filter((_, i) => i !== k);
  b.bH = b.bH.filter((_, i) => i !== k);
  b.wIn = wIn; b.mIn = mIn; b.wRec = wRec; b.mRec = mRec; b.wOut = wOut;
  void H2;
}

// ---------------------------------------------------------------------------
// Copy / serialisation
// ---------------------------------------------------------------------------

export function cloneGenome(g: Genome): Genome {
  return {
    id: g.id,
    parentIds: g.parentIds.slice(),
    generation: g.generation,
    architecture: g.architecture,
    segments: g.segments.map((s) => ({ ...s })),
    brain: {
      hiddenIds: g.brain.hiddenIds.slice(),
      inLabels: g.brain.inLabels.slice(),
      outLabels: g.brain.outLabels.slice(),
      wIn: g.brain.wIn.slice(),
      wRec: g.brain.wRec.slice(),
      bH: g.brain.bH.slice(),
      wOut: g.brain.wOut.slice(),
      bO: g.brain.bO.slice(),
      mIn: g.brain.mIn.slice(),
      mRec: g.brain.mRec.slice(),
    },
    bio: { ...g.bio },
    look: { ...g.look },
    mutations: g.mutations.map((m) => ({ ...m })),
    engineered: g.engineered,
    ...(g.birthSize !== undefined ? { birthSize: g.birthSize } : {}),
  };
}

/** Birth size range for the evolvable developmental rule (fraction of adult linear size). */
export const BIRTH_SIZE_RANGE: [number, number] = [0.35, 1];
export const DEFAULT_BIRTH_SIZE = 0.6;
export function birthSizeOf(g: Genome): number {
  const v = g.birthSize;
  return v === undefined || !Number.isFinite(v) ? DEFAULT_BIRTH_SIZE : Math.min(BIRTH_SIZE_RANGE[1], Math.max(BIRTH_SIZE_RANGE[0], v));
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Compact JSON-friendly form (rounded floats). */
export function serializeGenome(g: Genome, exact = false): Genome {
  const c = cloneGenome(g);
  if (exact) return c;
  c.segments.forEach((s) => {
    for (const k of ['attach', 'restAngle', 'length', 'radius', 'density', 'range', 'strength', 'stiffness', 'aniso'] as const) s[k] = r4(s[k]);
  });
  const b = c.brain;
  b.wIn = b.wIn.map(r4); b.wRec = b.wRec.map(r4); b.bH = b.bH.map(r4); b.wOut = b.wOut.map(r4); b.bO = b.bO.map(r4);
  for (const k of Object.keys(c.bio) as (keyof BioGenes)[]) c.bio[k] = r4(c.bio[k]);
  for (const k of Object.keys(c.look) as (keyof AppearanceGenes)[]) c.look[k] = r4(c.look[k]);
  if (c.birthSize !== undefined) c.birthSize = r4(c.birthSize);
  c.mutations = c.mutations.slice(0, 24).map((m) => ({ ...m, delta: r4(m.delta) }));
  return c;
}

export function isGenomeLike(x: unknown): x is Genome {
  const g = x as Genome;
  return !!g && typeof g === 'object' && Array.isArray(g.segments) && !!g.brain && Array.isArray(g.brain.wIn) && !!g.bio && !!g.look;
}

export function connectionCount(b: BrainGene): number {
  let n = 0;
  for (const v of b.mIn) n += v;
  for (const v of b.mRec) n += v;
  return n + b.wOut.length;
}

export function genomeMass(g: Genome): number {
  let m = 0;
  for (const s of g.segments) m += segmentMass(s);
  return m;
}

export function segmentMass(s: SegmentGene): number {
  const area = s.length * 2 * s.radius + Math.PI * s.radius * s.radius;
  return (s.density * area) / 100;
}

export function specimenCode(id: number): string {
  return 'ORG-' + String(id).padStart(6, '0');
}

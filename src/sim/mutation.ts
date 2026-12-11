import { Rng } from './rng';
import { clamp, wrapAngle } from './math';
import {
  BIO_RANGES, BioGenes, BrainGene, jointInLabel, jointOutLabel, Genome, IdSource, LIMITS, MutationRecord, SegmentGene,
  addHiddenNeuron, cloneGenome, removeHiddenNeuron, removeSegmentAt, syncBrain, validateGenome,
} from './genome';

export interface MutationSettings {
  /** Probability multiplier for each gene being mutated (0..3, 1 = default). */
  rate: number;
  /** Standard deviation multiplier for mutation sizes (0..3, 1 = default). */
  intensity: number;
  /** Allow structural (topology) mutations. */
  structural: boolean;
}

export const DEFAULT_MUTATION: MutationSettings = { rate: 1, intensity: 1, structural: true };

const SEG_PARAMS: { key: keyof SegmentGene; lo: number; hi: number; sd: number }[] = [
  { key: 'length', lo: LIMITS.length[0], hi: LIMITS.length[1], sd: 1.0 },
  { key: 'radius', lo: LIMITS.radius[0], hi: LIMITS.radius[1], sd: 0.3 },
  { key: 'density', lo: LIMITS.density[0], hi: LIMITS.density[1], sd: 0.06 },
  { key: 'range', lo: LIMITS.range[0], hi: LIMITS.range[1], sd: 0.08 },
  { key: 'strength', lo: LIMITS.strength[0], hi: LIMITS.strength[1], sd: 0.06 },
  { key: 'stiffness', lo: LIMITS.stiffness[0], hi: LIMITS.stiffness[1], sd: 0.06 },
  { key: 'aniso', lo: LIMITS.aniso[0], hi: LIMITS.aniso[1], sd: 0.8 },
  { key: 'attach', lo: -1, hi: 1, sd: 0.1 },
  { key: 'restAngle', lo: -Math.PI, hi: Math.PI, sd: 0.12 },
];

const BIO_SD: Record<keyof BioGenes, number> = {
  metabolism: 0.04, storage: 0.04, tempOpt: 0.06, tempTol: 0.025, reproThreshold: 0.03,
  offspringInvest: 0.02, maturity: 1.5, lifespan: 15, feedEff: 0.025, diet: 0.04,
  sensorRange: 5, fov: 0.08, chemSense: 0.05, oscFreq: 0.08, defense: 0.03, toxResist: 0.03,
};

/**
 * Produce a mutated copy of `parent`. Returns a NEW genome with a fresh id,
 * generation + 1 and a list of the mutations that were applied.
 */
export function mutateGenome(parent: Genome, rng: Rng, ids: IdSource, ms: MutationSettings = DEFAULT_MUTATION): Genome {
  const g = cloneGenome(parent);
  g.id = ids.nextGenomeId();
  g.parentIds = [parent.id];
  g.generation = parent.generation + 1;
  g.engineered = false;
  g.mutations = [];
  applyMutations(g, rng, ids, ms);
  return g;
}

export function applyMutations(g: Genome, rng: Rng, ids: IdSource, ms: MutationSettings): void {
  const rec: MutationRecord[] = g.mutations;
  let homologs: Homolog[] | null = null;
  const rate = ms.rate;
  const k = ms.intensity;
  const pSeg = 0.05 * rate;
  const pBio = 0.08 * rate;
  const pWeight = 0.03 * rate;

  // --- Parametric: morphology
  for (const s of g.segments) {
    if (s.mirrorOf !== -1) continue; // mirrored copies follow their partner
    for (const p of SEG_PARAMS) {
      if (!rng.chance(pSeg)) continue;
      const old = s[p.key] as number;
      let nv = old + rng.gauss() * p.sd * k;
      nv = p.key === 'restAngle' ? wrapAngle(nv) : clamp(nv, p.lo, p.hi);
      (s as unknown as Record<string, number>)[p.key] = nv;
      rec.push({ gene: `seg${s.id}.${p.key}`, delta: relDelta(old, nv), kind: 'param' });
    }
  }
  // --- Parametric: biology
  for (const key of Object.keys(BIO_RANGES) as (keyof BioGenes)[]) {
    if (!rng.chance(pBio)) continue;
    const [lo, hi] = BIO_RANGES[key];
    const old = g.bio[key];
    const nv = clamp(old + rng.gauss() * BIO_SD[key] * k, lo, hi);
    g.bio[key] = nv;
    rec.push({ gene: `bio.${key}`, delta: relDelta(old, nv), kind: 'param' });
  }
  // --- Parametric: appearance (drifts slowly, so colour tracks ancestry)
  if (rng.chance(0.3 * rate)) g.look.hue = (g.look.hue + rng.gauss() * 4 * k + 360) % 360;
  if (rng.chance(0.15 * rate)) g.look.sat = clamp(g.look.sat + rng.gauss() * 0.02 * k, 0.08, 0.5);
  if (rng.chance(0.15 * rate)) g.look.light = clamp(g.look.light + rng.gauss() * 0.02 * k, 0.4, 0.8);
  if (rng.chance(0.1 * rate)) g.look.pattern = clamp(g.look.pattern + rng.gauss() * 0.08 * k, 0, 1);

  // --- Parametric: neural weights
  const b = g.brain;
  let wChanged = 0;
  const mutArr = (arr: number[], sd: number) => {
    for (let i = 0; i < arr.length; i++) {
      if (rng.chance(pWeight)) {
        arr[i] = clamp(arr[i] + rng.gauss() * sd * k, -LIMITS.weight, LIMITS.weight);
        wChanged++;
      }
    }
  };
  mutArr(b.wIn, 0.35); mutArr(b.wRec, 0.2); mutArr(b.bH, 0.2); mutArr(b.wOut, 0.35); mutArr(b.bO, 0.2);
  if (wChanged > 0) rec.push({ gene: 'brain.weights', delta: wChanged, kind: 'param', note: `${wChanged} weights` });

  // --- Structural
  if (ms.structural) {
    const ps = 0.04 * rate;
    if (rng.chance(ps)) toggleConnection(b.mIn, rng, rec, 'input');
    if (rng.chance(ps * 0.5)) toggleConnection(b.mRec, rng, rec, 'recurrent');
    if (rng.chance(ps * 0.35) && b.hiddenIds.length < LIMITS.hidden[1]) {
      addHiddenNeuron(b, rng, ids);
      rec.push({ gene: 'brain.hidden', delta: 1, kind: 'structural', note: 'neuron added' });
    }
    if (rng.chance(ps * 0.25) && b.hiddenIds.length > LIMITS.hidden[0]) {
      removeHiddenNeuron(b, rng.int(0, b.hiddenIds.length - 1));
      rec.push({ gene: 'brain.hidden', delta: -1, kind: 'structural', note: 'neuron removed' });
    }
    if (rng.chance(ps * 0.4) && g.segments.length < LIMITS.maxSegments) {
      addSegment(g, rng, ids, rec);
    }
    if (rng.chance(ps * 0.3) && g.segments.length > LIMITS.minSegments) {
      removeTerminalSegment(g, rng, rec);
    }
    if (rng.chance(ps * 0.15) && g.segments.length < LIMITS.maxSegments) {
      homologs = duplicateLimb(g, rng, ids, rec);
    }
    if (rng.chance(ps * 0.2)) {
      // break or create symmetry
      const cands = g.segments.filter((s) => s.mirrorOf !== -1);
      if (cands.length && rng.chance(0.6)) {
        const s = rng.pick(cands);
        s.mirrorOf = -1;
        rec.push({ gene: `seg${s.id}.symmetry`, delta: -1, kind: 'structural', note: 'symmetry broken' });
      }
    }
    // --- Major mutation: rare, larger perturbation of one limb or the controller
    if (rng.chance(0.006 * rate)) {
      if (rng.chance(0.5) && g.segments.length > 1) {
        const s = g.segments[rng.int(1, g.segments.length - 1)];
        s.length = clamp(s.length * rng.range(0.5, 1.8), LIMITS.length[0], LIMITS.length[1]);
        s.restAngle = wrapAngle(s.restAngle + rng.gauss() * 1.2);
        s.range = clamp(s.range * rng.range(0.6, 1.6), LIMITS.range[0], LIMITS.range[1]);
        rec.push({ gene: `seg${s.id}`, delta: 0, kind: 'major', note: 'limb remodelled' });
      } else {
        for (let i = 0; i < b.wOut.length; i++) if (rng.chance(0.3)) b.wOut[i] = clamp(rng.gauss() * 1.2, -LIMITS.weight, LIMITS.weight);
        rec.push({ gene: 'brain.wOut', delta: 0, kind: 'major', note: 'motor mapping rewired' });
      }
    }
  }

  syncMirrors(g);
  syncBrain(g.brain, g.segments, rng);
  if (homologs) copyHomologousControl(g.brain, homologs);
  validateGenome(g, rng, ids);
}

interface Homolog { from: number; to: number; sign: number }

/**
 * Limb duplication: copy a limb (a segment and everything attached to it) onto
 * the same parent, either as a mirror-image partner or as a serial repeat at a
 * different attachment point. The copy gets new innovation ids, and its motor
 * and joint-sense wiring is copied from the original, so it starts out moving
 * like the limb it came from (mirrored for a mirror copy).
 */
function duplicateLimb(g: Genome, rng: Rng, ids: IdSource, rec: MutationRecord[]): Homolog[] | null {
  const segs = g.segments;
  const cands: { root: number; sub: number[] }[] = [];
  for (let r = 1; r < segs.length; r++) {
    const inSub = new Set([r]);
    const sub = [r];
    for (let i = r + 1; i < segs.length; i++) if (inSub.has(segs[i].parent)) { inSub.add(i); sub.push(i); }
    if (segs.length + sub.length <= LIMITS.maxSegments) cands.push({ root: r, sub });
  }
  if (!cands.length) return null;
  const { root, sub } = rng.pick(cands);
  const orig = segs[root];
  const mirror = orig.mirrorOf === -1 && !segs.some((x) => x.mirrorOf === orig.id) && rng.chance(0.5);
  const newIdx = new Map<number, number>();
  const out: Homolog[] = [];
  for (const i of sub) {
    const s = segs[i];
    const c: SegmentGene = { ...s, id: ids.nextInnovation(), mirrorOf: -1, parent: i === root ? s.parent : newIdx.get(s.parent)! };
    if (i === root) {
      if (mirror) { c.mirrorOf = s.id; c.restAngle = wrapAngle(-s.restAngle); }
      else c.attach = clamp(s.attach + rng.pick([-1, 1]) * rng.range(0.4, 0.9), -1, 1);
    } else if (mirror) c.restAngle = wrapAngle(-s.restAngle);
    newIdx.set(i, segs.length);
    segs.push(c);
    out.push({ from: s.id, to: c.id, sign: mirror ? -1 : 1 });
  }
  rec.push({ gene: `seg${segs[newIdx.get(root)!].id}`, delta: sub.length, kind: 'major', note: mirror ? `limb duplicated as a mirror pair (${sub.length} segment${sub.length > 1 ? 's' : ''})` : `limb duplicated in series (${sub.length} segment${sub.length > 1 ? 's' : ''})` });
  return out;
}

function copyHomologousControl(b: BrainGene, hs: Homolog[]) {
  const H = b.hiddenIds.length, NI = b.inLabels.length;
  const oi = new Map(b.outLabels.map((l, i) => [l, i]));
  const ii = new Map(b.inLabels.map((l, i) => [l, i]));
  for (const h of hs) {
    const of = oi.get(jointOutLabel(h.from)), ot = oi.get(jointOutLabel(h.to));
    if (of !== undefined && ot !== undefined) {
      for (let k = 0; k < H; k++) b.wOut[ot * H + k] = b.wOut[of * H + k] * h.sign;
      b.bO[ot] = b.bO[of] * h.sign;
    }
    const inf = ii.get(jointInLabel(h.from)), int = ii.get(jointInLabel(h.to));
    if (inf !== undefined && int !== undefined) {
      for (let k = 0; k < H; k++) { b.wIn[k * NI + int] = b.wIn[k * NI + inf] * h.sign; b.mIn[k * NI + int] = b.mIn[k * NI + inf]; }
    }
  }
}

function relDelta(old: number, nv: number): number {
  if (Math.abs(old) < 1e-6) return nv - old;
  return (nv - old) / Math.abs(old);
}

function toggleConnection(mask: number[], rng: Rng, rec: MutationRecord[], kind: string) {
  if (!mask.length) return;
  const i = rng.int(0, mask.length - 1);
  mask[i] = mask[i] ? 0 : 1;
  rec.push({ gene: `brain.${kind}`, delta: mask[i] ? 1 : -1, kind: 'structural', note: mask[i] ? 'connection added' : 'connection disabled' });
}

function addSegment(g: Genome, rng: Rng, ids: IdSource, rec: MutationRecord[]) {
  const parentIdx = rng.int(0, g.segments.length - 1);
  const p = g.segments[parentIdx];
  // Most additions extend a chain (attach at the far end); some branch.
  const extend = rng.chance(0.6);
  const ns: SegmentGene = {
    id: ids.nextInnovation(),
    parent: parentIdx,
    attach: extend ? (parentIdx === 0 ? -1 : 1) : rng.range(-0.8, 0.8),
    restAngle: extend ? (parentIdx === 0 ? Math.PI : rng.gauss() * 0.3) : rng.pick([-1, 1]) * rng.range(0.8, 2.0),
    length: clamp(p.length * rng.range(0.6, 1.0), LIMITS.length[0], LIMITS.length[1]),
    radius: clamp(p.radius * rng.range(0.6, 0.95), LIMITS.radius[0], LIMITS.radius[1]),
    density: p.density,
    range: rng.range(0.4, 0.9),
    strength: rng.range(0.3, 0.7),
    stiffness: rng.range(0.3, 0.7),
    aniso: p.aniso,
    mirrorOf: -1,
  };
  g.segments.push(ns);
  rec.push({ gene: `seg${ns.id}`, delta: 1, kind: 'structural', note: 'segment added' });
}

function removeTerminalSegment(g: Genome, rng: Rng, rec: MutationRecord[]) {
  const hasChild = new Set(g.segments.map((s) => s.parent));
  const leaves: number[] = [];
  for (let i = 1; i < g.segments.length; i++) if (!hasChild.has(i)) leaves.push(i);
  if (!leaves.length) return;
  const idx = rng.pick(leaves);
  const id = g.segments[idx].id;
  g.segments = removeSegmentAt(g.segments, idx);
  rec.push({ gene: `seg${id}`, delta: -1, kind: 'structural', note: 'terminal segment removed' });
}

/** Mirrored segments copy their partner's parameters with a reflected rest angle. */
export function syncMirrors(g: Genome) {
  const byId = new Map(g.segments.map((s) => [s.id, s]));
  for (const s of g.segments) {
    if (s.mirrorOf === -1) continue;
    const m = byId.get(s.mirrorOf);
    if (!m || m.mirrorOf !== -1) { s.mirrorOf = -1; continue; }
    s.length = m.length; s.radius = m.radius; s.density = m.density; s.range = m.range;
    s.strength = m.strength; s.stiffness = m.stiffness; s.aniso = m.aniso; s.attach = m.attach;
    s.restAngle = wrapAngle(-m.restAngle);
  }
}

// ---------------------------------------------------------------------------
// Crossover (sexual reproduction, optional)
// ---------------------------------------------------------------------------

/**
 * Gene-identity-respecting crossover. The body plan (segment topology) is
 * inherited from parent A; segment parameters are swapped only for segments
 * with matching innovation ids. Neural weights are mixed only for matching
 * labels and matching hidden neuron ids, so incompatible structure is never
 * blended blindly.
 */
export function crossover(a: Genome, b: Genome, rng: Rng, ids: IdSource): Genome {
  const g = cloneGenome(a);
  g.id = ids.nextGenomeId();
  g.parentIds = [a.id, b.id];
  g.generation = Math.max(a.generation, b.generation) + 1;
  g.mutations = [];
  const bSeg = new Map(b.segments.map((s) => [s.id, s]));
  for (const s of g.segments) {
    const o = bSeg.get(s.id);
    if (!o || !rng.chance(0.5)) continue;
    s.length = o.length; s.radius = o.radius; s.density = o.density; s.range = o.range;
    s.strength = o.strength; s.stiffness = o.stiffness; s.aniso = o.aniso;
  }
  for (const k of Object.keys(g.bio) as (keyof BioGenes)[]) if (rng.chance(0.5)) g.bio[k] = b.bio[k];
  if (rng.chance(0.5)) g.look = { ...b.look, hue: (a.look.hue + b.look.hue) / 2 };

  // Neural: mix rows of matching hidden neurons with matching input/output labels.
  const ga = g.brain, gb = b.brain;
  const hIdx = new Map(gb.hiddenIds.map((id, i) => [id, i]));
  const inIdx = new Map(gb.inLabels.map((l, i) => [l, i]));
  const outIdx = new Map(gb.outLabels.map((l, i) => [l, i]));
  const NIa = ga.inLabels.length, NIb = gb.inLabels.length;
  const Ha = ga.hiddenIds.length, Hb = gb.hiddenIds.length;
  for (let h = 0; h < Ha; h++) {
    const hb = hIdx.get(ga.hiddenIds[h]);
    if (hb === undefined || !rng.chance(0.5)) continue;
    for (let i = 0; i < NIa; i++) {
      const ib = inIdx.get(ga.inLabels[i]);
      if (ib === undefined) continue;
      ga.wIn[h * NIa + i] = gb.wIn[hb * NIb + ib];
      ga.mIn[h * NIa + i] = gb.mIn[hb * NIb + ib];
    }
    ga.bH[h] = gb.bH[hb];
    for (let o = 0; o < ga.outLabels.length; o++) {
      const ob = outIdx.get(ga.outLabels[o]);
      if (ob !== undefined) ga.wOut[o * Ha + h] = gb.wOut[ob * Hb + hb];
    }
  }
  syncMirrors(g);
  syncBrain(g.brain, g.segments, rng);
  validateGenome(g, rng, ids);
  return g;
}

// ---------------------------------------------------------------------------
// Genetic distance (used for species clustering)
// ---------------------------------------------------------------------------

export interface DistanceWeights { morph: number; neural: number; param: number }
export const DEFAULT_DISTANCE_WEIGHTS: DistanceWeights = { morph: 1.0, neural: 0.6, param: 0.8 };

/** Normalised genetic distance in roughly [0, ~2]. Each component is in [0, 1]. */
export function geneticDistance(a: Genome, b: Genome, w: DistanceWeights = DEFAULT_DISTANCE_WEIGHTS): number {
  const c = distanceComponents(a, b);
  return w.morph * c.morph + w.neural * c.neural + w.param * c.param;
}

export function distanceComponents(a: Genome, b: Genome): { morph: number; neural: number; param: number } {
  // Morphology: unmatched segment fraction + mean normalised param diff of matched ones
  const bm = new Map(b.segments.map((s) => [s.id, s]));
  let matched = 0;
  let diff = 0;
  for (const s of a.segments) {
    const o = bm.get(s.id);
    if (!o) continue;
    matched++;
    diff += Math.abs(s.length - o.length) / (LIMITS.length[1] - LIMITS.length[0]);
    diff += Math.abs(s.radius - o.radius) / (LIMITS.radius[1] - LIMITS.radius[0]);
    diff += Math.abs(wrapAngle(s.restAngle - o.restAngle)) / Math.PI;
    diff += Math.abs(s.range - o.range) / (LIMITS.range[1] - LIMITS.range[0]);
    diff += Math.abs(s.strength - o.strength);
    diff += Math.abs(s.aniso - o.aniso) / (LIMITS.aniso[1] - LIMITS.aniso[0]);
  }
  const total = Math.max(a.segments.length, b.segments.length);
  const unmatched = (a.segments.length - matched) + (b.segments.length - matched);
  const segCountDiff = Math.abs(a.segments.length - b.segments.length) / LIMITS.maxSegments;
  const morph = Math.min(1, 0.5 * (unmatched / (2 * total)) + 0.3 * (matched ? diff / (matched * 6) * 3 : 1) + 0.2 * segCountDiff * 3);

  // Neural: compare matched hidden neurons on matched labels
  const A = a.brain, B = b.brain;
  const hIdx = new Map(B.hiddenIds.map((id, i) => [id, i]));
  const inIdx = new Map(B.inLabels.map((l, i) => [l, i]));
  let wd = 0, wn = 0, hm = 0;
  for (let h = 0; h < A.hiddenIds.length; h++) {
    const hb = hIdx.get(A.hiddenIds[h]);
    if (hb === undefined) continue;
    hm++;
    for (let i = 0; i < A.inLabels.length; i += 2) { // subsample for speed
      const ib = inIdx.get(A.inLabels[i]);
      if (ib === undefined) continue;
      const wa = A.mIn[h * A.inLabels.length + i] ? A.wIn[h * A.inLabels.length + i] : 0;
      const wb = B.mIn[hb * B.inLabels.length + ib] ? B.wIn[hb * B.inLabels.length + ib] : 0;
      wd += Math.min(2, Math.abs(wa - wb));
      wn++;
    }
  }
  const hTot = Math.max(A.hiddenIds.length, B.hiddenIds.length);
  const hiddenMismatch = 1 - hm / hTot;
  const neural = Math.min(1, 0.5 * hiddenMismatch + 0.5 * (wn ? wd / wn / 1.2 : 1));

  // Biological params
  let pd = 0, pn = 0;
  for (const k of Object.keys(BIO_RANGES) as (keyof BioGenes)[]) {
    const [lo, hi] = BIO_RANGES[k];
    pd += Math.abs(a.bio[k] - b.bio[k]) / (hi - lo);
    pn++;
  }
  const param = Math.min(1, (pd / pn) * 4);
  return { morph, neural, param };
}

/** Human-readable trait comparison against an ancestor. */
export function compareTraits(child: Genome, ancestor: Genome): { label: string; delta: number | null; text: string }[] {
  const out: { label: string; delta: number | null; text: string }[] = [];
  const pct = (a: number, b: number) => (b === 0 ? 0 : (a - b) / Math.abs(b));
  const meanLimb = (g: Genome) => g.segments.length > 1 ? g.segments.slice(1).reduce((s, x) => s + x.length, 0) / (g.segments.length - 1) : 0;
  const meanStr = (g: Genome) => g.segments.reduce((s, x) => s + x.strength, 0) / g.segments.length;
  const rows: [string, number, number][] = [
    ['Limb length', meanLimb(child), meanLimb(ancestor)],
    ['Motor strength', meanStr(child), meanStr(ancestor)],
    ['Basal metabolism', child.bio.metabolism, ancestor.bio.metabolism],
    ['Sensor radius', child.bio.sensorRange, ancestor.bio.sensorRange],
    ['Field of view', child.bio.fov, ancestor.bio.fov],
    ['Diet (carnivory)', child.bio.diet, ancestor.bio.diet],
    ['Temp. optimum', child.bio.tempOpt, ancestor.bio.tempOpt],
    ['Repro. threshold', child.bio.reproThreshold, ancestor.bio.reproThreshold],
    ['Offspring invest.', child.bio.offspringInvest, ancestor.bio.offspringInvest],
    ['Oscillator freq.', child.bio.oscFreq, ancestor.bio.oscFreq],
  ];
  for (const [label, a, b] of rows) {
    const d = pct(a, b);
    if (Math.abs(d) < 0.001) continue;
    out.push({ label, delta: d, text: `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}%` });
  }
  const sd = child.segments.length - ancestor.segments.length;
  if (sd !== 0) out.push({ label: 'Body segments', delta: null, text: `${sd > 0 ? '+' : ''}${sd}` });
  const hd = child.brain.hiddenIds.length - ancestor.brain.hiddenIds.length;
  if (hd !== 0) out.push({ label: 'Hidden neurons', delta: null, text: `${hd > 0 ? '+' : ''}${hd}` });
  const cc = (g: Genome) => g.brain.mIn.reduce((s, v) => s + v, 0) + g.brain.mRec.reduce((s, v) => s + v, 0);
  const cd = cc(child) - cc(ancestor);
  if (cd !== 0) out.push({ label: 'Neural connections', delta: null, text: `${cd > 0 ? '+' : ''}${cd}` });
  return out;
}

import { Ancestry, LineageRecord } from './ancestry';
import { PLASTICITY_RATE } from './brain';
import { applyPatch, diffJSON, PatchOp } from './patch';
import { PHYS, developedMass } from './body';
import { DEFAULT_TEMP_BASE } from './config';
import { SimSettings } from './config';
import {
  ARCHITECTURES, Architecture, BIRTH_SIZE_RANGE, Genome, birthSizeOf, SimpleIdSource, cloneGenome, connectionCount,
  isGenomeLike, randomGenome, serializeGenome, specimenCode, validateGenome,
} from './genome';
import { History } from './history';
import { clamp, segSegClosest } from './math';
import { crossover, geneticDistance, mutateGenome } from './mutation';
import { CAUSE_LABEL, DeathCause, ENERGY, Neighbor, Organism } from './organism';
import { CF, CS, DetailMsg, FLAG, Hud, LabGenStat, Milestone, SF, SS, TimelineEntry } from './protocol';
import { Rng } from './rng';
import { SpeciesRegistry } from './species';
import { CELL, EVENT_INFO, EventType, KMAX, ROCK_RADIUS, World } from './world';

/** v2: ancestry genomes may be stored as patches against the parent's genome. */
export const SAVE_VERSION = 2;
/** Birth size and growth increment for developmental growth. */
const DEV_STEP = 0.05;
/** How far past the mouth a bite reaches (world units). */
const BITE_REACH = 3;
const NEURAL_EVERY = 4; // 15 Hz at 60 Hz physics
const ENV_EVERY = 12; // 5 Hz
const STATS_EVERY = 60; // 1 Hz
const INNOVATION_SPREAD = 12;
const MILESTONE_GENS = [0, 1, 2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000];

export interface Intervention { t: number; kind: string; detail: string; x?: number; y?: number }

/**
 * Uniform grid over the world, rebuilt each step with a counting sort (no
 * per-step allocation once warm). Within a cell, organisms keep insertion order.
 */
class SpatialHash {
  cell: number;
  private gw = 0; private gh = 0;
  private start = new Int32Array(0);
  private items: Organism[] = [];
  private cellOf = new Int32Array(0);
  constructor(cell: number) { this.cell = cell; }
  build(orgs: Organism[], W: number, H: number) {
    const c = this.cell;
    const gw = Math.ceil(W / c) + 1, gh = Math.ceil(H / c) + 1;
    if (gw !== this.gw || gh !== this.gh) { this.gw = gw; this.gh = gh; this.start = new Int32Array(gw * gh + 1); }
    const start = this.start;
    start.fill(0);
    if (this.cellOf.length < orgs.length) this.cellOf = new Int32Array(orgs.length * 2);
    const cellOf = this.cellOf;
    for (let k = 0; k < orgs.length; k++) {
      const o = orgs[k];
      const cx = Math.min(gw - 1, Math.max(0, Math.floor(o.x / c)));
      const cy = Math.min(gh - 1, Math.max(0, Math.floor(o.y / c)));
      const ci = cy * gw + cx;
      cellOf[k] = ci;
      start[ci + 1]++;
    }
    for (let i = 0; i < gw * gh; i++) start[i + 1] += start[i];
    this.items.length = orgs.length;
    const fill = this.fillBuf.length >= gw * gh ? this.fillBuf : (this.fillBuf = new Int32Array(gw * gh * 2));
    fill.set(start.subarray(0, gw * gh));
    for (let k = 0; k < orgs.length; k++) this.items[fill[cellOf[k]]++] = orgs[k];
  }
  private fillBuf = new Int32Array(0);
  query(x: number, y: number, r: number, out: Organism[]): Organism[] {
    out.length = 0;
    const c = this.cell, gw = this.gw, gh = this.gh;
    if (!gw) return out;
    const x0 = Math.max(0, Math.floor((x - r) / c)), x1 = Math.min(gw - 1, Math.floor((x + r) / c));
    const y0 = Math.max(0, Math.floor((y - r) / c)), y1 = Math.min(gh - 1, Math.floor((y + r) / c));
    const start = this.start, items = this.items;
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const ci = cy * gw + cx;
      for (let k = start[ci], e = start[ci + 1]; k < e; k++) out.push(items[k]);
    }
    return out;
  }
}

export interface EnergyLedger {
  seeded: number; plantEaten: number; meatEaten: number; predationGain: number; predationDrained: number;
  basal: number; movement: number; upkeep: number; stress: number; feeding: number;
  reproductionTransfer: number; build: number; carcass: number;
}

export class Simulation {
  settings: SimSettings;
  rng: Rng;
  ids: SimpleIdSource;
  world: World;
  organisms: Organism[] = [];
  byId = new Map<number, Organism>();
  species = new SpeciesRegistry();
  ancestry = new Ancestry();
  history = new History();
  interventions: Intervention[] = [];
  timeline: TimelineEntry[] = [];
  milestones: Milestone[] = [];
  time = 0;
  stepCount = 0;
  nextOrgId = 1;
  hash = new SpatialHash(64);
  capBlocked = false;
  selectedId = 0;
  ledger: EnergyLedger = { seeded: 0, plantEaten: 0, meatEaten: 0, predationGain: 0, predationDrained: 0, basal: 0, movement: 0, upkeep: 0, stress: 0, feeding: 0, reproductionTransfer: 0, build: 0, carcass: 0 };
  // per-second counters
  private secBirths = 0;
  /** Cumulative counters for the interface (soundscape, HUD); statistics only. */
  totalBirths = 0;
  /**
   * Morphological innovation tracker: body forms (segment count, branch points,
   * depth) seen in this experiment. A form is reported once, and only after it
   * has spread to INNOVATION_SPREAD living organisms, so a single odd mutant is
   * never announced as a breakthrough.
   */
  forms = new Map<string, { first: number; origin: number; living: number; peak: number; reported: boolean }>();
  innovations: { t: number; key: string; text: string; origin: number }[] = [];
  totalDeaths = 0;
  private secDeaths = 0;
  private secCause: Record<DeathCause, number> = { starvation: 0, stress: 0, toxicity: 0, predation: 0, age: 0 };
  private secMutations = 0;
  private secMoveEnergy = 0;
  private secDistance = 0;
  private immigrationTimer = 0;
  private scheduledDone = new Set<number>();
  // timing diagnostics
  physMs = 0;
  neuralMs = 0;
  // lab mode
  labGeneration = 0;
  labTimer = 0;
  labStats: LabGenStat[] = [];
  labBestEver: { fitness: number; genome: Genome | null; generation: number } = { fitness: -Infinity, genome: null, generation: 0 };
  labHeading = 0;
  labTarget = { x: 0, y: 0 };
  /** Target trials: each organism's mirrored twin (same genome, opposite start heading). */
  labPair = new Map<number, number>();
  private labSpin = new Map<number, number>();
  private nbBuf: Organism[] = [];
  private nbOut: Neighbor[] = [];
  private nbPool: Neighbor[] = [];
  /** Accumulated mechanical energy per organism since the last neural tick. */

  constructor(settings: SimSettings, opts: { empty?: boolean } = {}) {
    this.settings = structuredCloneSafe(settings);
    this.rng = new Rng(settings.seed);
    this.ids = new SimpleIdSource();
    this.world = new World(settings.world, opts.empty ? null : this.rng.fork('world'));
    this.species.threshold = settings.speciesThreshold;
    if (opts.empty) return;
    if (settings.mode === 'lab') this.initLab();
    else this.seedFounders(settings.initialPopulation);
    this.log('system', `Experiment initialised`, `seed ${settings.seed}`);
  }

  get isLab() { return this.settings.mode === 'lab'; }

  // ================================================================ creation

  private log(kind: TimelineEntry['kind'], label: string, detail?: string, x?: number, y?: number) {
    this.timeline.push({ t: this.time, kind, label, detail, x, y });
    if (this.timeline.length > 800) this.timeline.splice(0, this.timeline.length - 800);
  }

  intervention(kind: string, detail: string, x?: number, y?: number) {
    this.interventions.push({ t: this.time, kind, detail, x, y });
    if (this.interventions.length > 5000) this.interventions.splice(0, this.interventions.length - 5000);
    this.log('intervention', kind, detail, x, y);
  }

  /** Find a free land position, preferring fertile cells. */
  randomSpawnPoint(): { x: number; y: number } {
    const w = this.world;
    let best = { x: w.W / 2, y: w.H / 2 };
    let bestScore = -1;
    for (let k = 0; k < 14; k++) {
      const x = this.rng.range(60, w.W - 60), y = this.rng.range(60, w.H - 60);
      const i = w.idx(x, y);
      if (w.rock[i] || w.waterDepth(i) > 0.05) continue;
      const score = w.K[i] + this.rng.next() * 10;
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
    return best;
  }

  seedFounders(n: number) {
    const archs = this.settings.architectures.length ? this.settings.architectures : ARCHITECTURES;
    // Founders descend from a few random progenitors per architecture, heavily
    // varied, so the starting population is diverse but not n unrelated species.
    const progenitors: Genome[] = [];
    // When predation is enabled, every body plan also gets an omnivorous
    // progenitor, so carnivory is present from the beginning instead of having
    // to cross a fitness valley (herbivores digest plants better as diet rises),
    // and it is not tied to the fate of one body plan.
    const omni = !!this.settings.predation;
    // Progenitors come from the world they are seeded into: their preferred
    // temperature range is shifted by how much colder or warmer this world is
    // than the default climate (in FROST, by -0.7). Centring it on the base
    // temperature itself made default worlds' early crashes deeper (6 seeds).
    const tc = this.tempShift();
    archs.forEach((a) => {
      for (let k = 0; k < 2; k++) progenitors.push(randomGenome(a, this.rng, this.ids, { tempCentre: tc }));
      if (omni) progenitors.push(randomGenome(a, this.rng, this.ids, { dietBias: 0.5, tempCentre: tc }));
    });
    for (let k = 0; k < n; k++) {
      const base = progenitors[k % progenitors.length];
      const g = mutateGenome(base, this.rng, this.ids, { rate: 2.5, intensity: 2, structural: true });
      g.generation = 0;
      g.parentIds = [];
      g.mutations = [];
      const p = this.randomSpawnPoint();
      this.addOrganism(g, p.x, p.y, this.rng.range(-Math.PI, Math.PI), null, false, 0.5);
    }
  }

  private safePoint(x: number, y: number): { x: number; y: number } {
    const w = this.world;
    for (let k = 0; k < 8; k++) {
      const px = clamp(x + (k ? this.rng.range(-30, 30) * k : 0), 30, w.W - 30);
      const py = clamp(y + (k ? this.rng.range(-30, 30) * k : 0), 30, w.H - 30);
      if (!w.rock[w.idx(px, py)]) return { x: px, y: py };
    }
    return { x: clamp(x, 30, w.W - 30), y: clamp(y, 30, w.H - 30) };
  }

  /**
   * Create an organism. If `parent` is null the energy is seeded from outside
   * the ecosystem (founders, immigrants, user spawns) and recorded as such.
   */
  addOrganism(g: Genome, x: number, y: number, angle: number, parent: Organism | null, manual: boolean, energyFrac = 0.6, energy?: number, parent2?: Organism | null, scale = 1): Organism {
    const p = this.safePoint(x, y);
    const o = new Organism(this.nextOrgId++, g, p.x, p.y, angle, 0, this.time, scale);
    if (this.settings.feathering === false) o.body.setFeathering(false);
    if (this.settings.cpg) o.cpg = true;
    o.energy = energy !== undefined ? Math.min(energy, o.Emax) : o.Emax * energyFrac;
    o.manual = manual;
    if (!parent) this.ledger.seeded += o.energy + o.mass * ENERGY.buildPerMass;
    if (this.settings.plasticity) o.brain.plasticity = PLASTICITY_RATE;
    const sp = this.species.classify(g, o.id, parent ? parent.speciesId : 0, this.time);
    if (sp.totalMembers === 0 && sp.founderId === o.id && (parent || this.time > 0)) {
      this.log('species', `New cluster ${sp.name}`, parent ? `diverged from ${this.species.byId.get(parent.speciesId)?.name ?? '—'}` : 'introduced');
      this.ancestry.protectedIds.add(o.id);
    }
    if (sp.founderId === o.id) this.ancestry.protectedIds.add(o.id);
    this.species.join(sp, this.time);
    o.speciesId = sp.id;
    this.organisms.push(o);
    this.byId.set(o.id, o);
    this.trackForm(o, true);
    const rec: LineageRecord = {
      id: o.id, parentId: parent ? parent.id : 0, parent2Id: parent2 ? parent2.id : 0,
      generation: g.generation, speciesId: sp.id, born: this.time, died: -1, cause: null,
      segments: g.segments.length, mass: o.mass, offspring: 0, manual, genome: serializeGenome(g), hue: g.look.hue,
    };
    this.ancestry.add(rec);
    this.checkMilestone(o);
    return o;
  }

  private trackForm(o: Organism, born: boolean) {
    if (this.isLab) return;
    const key = o.formKey || (o.formKey = formKey(o.genome));
    let f = this.forms.get(key);
    if (!f) {
      // forms present among founders (or introduced by hand) are not innovations
      f = { first: this.time, origin: o.id, living: 0, peak: 0, reported: !o.genome.generation || o.manual };
      this.forms.set(key, f);
    }
    f.living += born ? 1 : -1;
    if (f.living > f.peak) f.peak = f.living;
    if (!f.reported && f.living >= INNOVATION_SPREAD) {
      f.reported = true;
      const text = `New body form spread: ${describeForm(key)}. First appeared in ${specimenCode(f.origin)} at ${Math.round(f.first)} s; now ${f.living} living carriers.`;
      this.innovations.push({ t: this.time, key, text, origin: f.origin });
      this.ancestry.protectedIds.add(f.origin);
      this.log('innovation', `New body form spread (${describeForm(key)})`, `first seen in ${specimenCode(f.origin)} · ${f.living} carriers`);
    }
  }

  private checkMilestone(o: Organism) {
    const gen = o.genome.generation;
    if (!MILESTONE_GENS.includes(gen)) return;
    if (this.milestones.some((m) => m.gen === gen)) return;
    this.milestones.push({ gen, time: this.time, orgId: o.id, speciesId: o.speciesId, genome: serializeGenome(o.genome) });
    this.ancestry.protectedIds.add(o.id);
    if (gen > 0) this.log('milestone', `Generation ${gen} reached`, specimenCode(o.id));
  }

  // ================================================================ stepping

  /** Advance one fixed physics step (1/60 s). */
  step() {
    const dt = PHYS.dt;
    const neural = this.stepCount % NEURAL_EVERY === 0;
    const w = this.world;
    // spatial index
    this.hash.build(this.organisms, this.world.W, this.world.H);

    if (neural) {
      const t0 = now();
      const ndt = dt * NEURAL_EVERY;
      const ctx = { world: w, neighbors: (x: number, y: number, r: number, self: Organism) => this.neighbors(x, y, r, self) };
      for (const o of this.organisms) {
        o.sense(ctx, ndt);
        o.think();
      }
      this.neuralMs = this.neuralMs * 0.9 + (now() - t0) * 0.1;
    }

    const t1 = now();
    for (const o of this.organisms) {
      o.body.touch.fill(0);
      const e = o.physics(dt, w, this.time);
      o.moveAcc += e;
    }
    this.updateBounds();
    this.resolveContacts();
    this.resolveStatic();
    // contact pushes move segments individually; re-close the joints of bodies
    // that touched something this step so crowded organisms never look torn
    for (const o of this.organisms) {
      const t = o.body.touch;
      let touched = false;
      for (let i = 0; i < t.length; i++) if (t[i] > 0) { touched = true; break; }
      if (touched) { o.body.projectJoints(2); o.body.updateTrig(); }
    }
    for (const o of this.organisms) o.odometry(dt);
    this.physMs = this.physMs * 0.9 + (now() - t1) * 0.1;

    if (neural) this.biology(dt * NEURAL_EVERY);

    if (this.stepCount % ENV_EVERY === 0) {
      w.time = this.time;
      w.update(dt * ENV_EVERY);
      if (this.settings.odour) w.updateOdour(); else if (w.odourR) { w.odourR = null; w.odourM = null; }
      this.runSchedule();
    }
    this.time += dt;
    this.stepCount++;
    if (this.stepCount % STATS_EVERY === 0) {
      if (!this.isLab) this.sampleStats();
      if (this.stepCount % (STATS_EVERY * 30) === 0) this.maintenance();
    }
    if (this.isLab) this.labTick(dt);
  }

  private runSchedule() {
    this.settings.scheduledEvents.forEach((e, i) => {
      if (this.scheduledDone.has(i) || this.time < e.time) return;
      this.scheduledDone.add(i);
      this.triggerEvent(e.type, this.world.W / 2, this.world.H / 2, 200, false);
    });
  }

  neighbors(x: number, y: number, r: number, self: Organism): Neighbor[] {
    const cands = this.hash.query(x, y, r, this.nbBuf);
    const out = this.nbOut, pool = this.nbPool;
    out.length = 0;
    for (const o of cands) {
      if (o === self) continue;
      const d = Math.hypot(o.x - x, o.y - y);
      if (d <= r) {
        // reuse entry objects: the returned list is only valid until the next call
        let e = pool[out.length];
        if (!e) { e = { org: o, dist: d }; pool.push(e); } else { e.org = o; e.dist = d; }
        out.push(e);
      }
    }
    return out;
  }

  // ------------------------------------------------------------- contacts

  private ssOut = { s: 0, t: 0, d2: 0 };

  /** Per-step bounds: head-anchored extent, and a tight circle around the segment centroid. */
  private maxExt = 0;
  private updateBounds() {
    let maxExt = 0;
    for (const o of this.organisms) {
      o.ext = o.body.extent(); if (o.ext > maxExt) maxExt = o.ext;
      // tighter bounding circle around the segment centroid, for the pair filter
      const b = o.body; let cx = 0, cy = 0;
      for (let i = 0; i < b.n; i++) { cx += b.x[i]; cy += b.y[i]; }
      cx /= b.n; cy /= b.n;
      let cr = 0;
      for (let i = 0; i < b.n; i++) { const dx = b.x[i] - cx, dy = b.y[i] - cy; const r = Math.sqrt(dx * dx + dy * dy) + b.len[i] * 0.5 + b.rad[i]; if (r > cr) cr = r; }
      o.bcx = cx; o.bcy = cy; o.bcr = cr + 1; // +1: positions shift slightly while contacts resolve
    }
    this.maxExt = maxExt;
  }

  private resolveContacts() {
    if (this.isLab) return; // lab individuals are evaluated independently
    const buf: Organism[] = [];
    const maxExt = this.maxExt;
    for (const a of this.organisms) {
      const ea = a.ext;
      this.hash.query(a.x, a.y, ea + maxExt, buf);
      for (const b of buf) {
        if (b.id <= a.id) continue;
        const dx = a.bcx - b.bcx, dy = a.bcy - b.bcy, rr = a.bcr + b.bcr;
        if (dx * dx + dy * dy > rr * rr) continue;
        this.collidePair(a, b);
      }
    }
  }

  private collidePair(A: Organism, B: Organism) {
    const a = A.body, b = B.body;
    const o = this.ssOut;
    const bcx = B.bcx, bcy = B.bcy, bcr = B.bcr;
    for (let i = 0; i < a.n; i++) {
      const hlA = a.len[i] * 0.5;
      // segment i cannot reach any part of B
      const ex = a.x[i] - bcx, ey = a.y[i] - bcy, er = hlA + a.rad[i] + bcr;
      if (ex * ex + ey * ey > er * er) continue;
      const cAi = a.cs[i], sAi = a.sn[i];
      const p1x = a.x[i] - cAi * hlA, p1y = a.y[i] - sAi * hlA, q1x = a.x[i] + cAi * hlA, q1y = a.y[i] + sAi * hlA;
      for (let j = 0; j < b.n; j++) {
        const rr = a.rad[i] + b.rad[j];
        const dxc = a.x[i] - b.x[j], dyc = a.y[i] - b.y[j];
        const reach = hlA + b.len[j] * 0.5 + rr;
        if (dxc * dxc + dyc * dyc > reach * reach) continue;
        const hlB = b.len[j] * 0.5;
        const cB = b.cs[j], sB = b.sn[j];
        const p2x = b.x[j] - cB * hlB, p2y = b.y[j] - sB * hlB, q2x = b.x[j] + cB * hlB, q2y = b.y[j] + sB * hlB;
        segSegClosest(p1x, p1y, q1x, q1y, p2x, p2y, q2x, q2y, o);
        if (o.d2 >= rr * rr) continue;
        const d = Math.sqrt(o.d2) || 1e-4;
        const ax = p1x + (q1x - p1x) * o.s, ay = p1y + (q1y - p1y) * o.s;
        const bx = p2x + (q2x - p2x) * o.t, by = p2y + (q2y - p2y) * o.t;
        let nx = (ax - bx) / d, ny = (ay - by) / d;
        if (o.d2 < 1e-8) { nx = 1; ny = 0; }
        const pen = rr - d;
        const wa = a.invM[i], wb = b.invM[j];
        const ws = wa + wb;
        const corr = pen * 0.5;
        a.x[i] += nx * corr * (wa / ws); a.y[i] += ny * corr * (wa / ws);
        b.x[j] -= nx * corr * (wb / ws); b.y[j] -= ny * corr * (wb / ws);
        // remove approaching relative normal velocity (inelastic)
        const rvn = (a.vx[i] - b.vx[j]) * nx + (a.vy[i] - b.vy[j]) * ny;
        if (rvn < 0) {
          const jimp = -rvn / ws;
          a.vx[i] += nx * jimp * wa; a.vy[i] += ny * jimp * wa;
          b.vx[j] -= nx * jimp * wb; b.vy[j] -= ny * jimp * wb;
        }
        a.touch[i] += pen; b.touch[j] += pen;
      }
    }
  }

  /** Shift of founders' preferred temperature for this world's climate (0 for the default climate). */
  private tempShift() { return this.settings.world.tempBase - DEFAULT_TEMP_BASE; }

  /** Closest organism with a segment within biting reach of o's mouth (a few units past the head). */
  private preyAtMouth(o: Organism): Organism | null {
    const m = o.mouth();
    const reach = o.body.rad[0] * 0.5 + BITE_REACH;
    const nbs = this.neighbors(m.x, m.y, reach + this.maxExt, o);
    let best: Organism | null = null, bestGap = Infinity;
    for (const nb of nbs) {
      const V = nb.org;
      if (!V.alive) continue;
      const b = V.body;
      for (let j = 0; j < b.n; j++) {
        const hl = b.len[j] * 0.5, c = b.cs[j], sn = b.sn[j];
        // distance from the mouth point to segment j's axis
        const t = Math.max(-hl, Math.min(hl, (m.x - b.x[j]) * c + (m.y - b.y[j]) * sn));
        const gap = Math.hypot(m.x - (b.x[j] + c * t), m.y - (b.y[j] + sn * t)) - b.rad[j];
        if (gap <= reach && gap < bestGap) { bestGap = gap; best = V; }
      }
    }
    return best;
  }

  /** Predatory feeding: requires the prey's body at the mouth, feeding activation and carnivory. */
  private bite(P: Organism, V: Organism, dt: number) {
    if (P.feed <= 0.2 || P.genome.bio.diet < 0.3 || !V.alive) return;
    const pb = P.genome.bio;
    const strength = ENERGY.biteRate * P.mass75 * pb.diet * P.feed * (1 - 0.75 * V.genome.bio.defense);
    const drained = Math.min(V.energy, strength * dt);
    if (drained <= 0) return;
    V.energy -= drained;
    V.health -= (strength * dt) / (V.mass * 25);
    V.lastAttacked = this.time;
    V.attackedBy = P.id;
    const gain = drained * pb.feedEff * (0.2 + 0.8 * pb.diet);
    const room = P.Emax - P.energy;
    const g = Math.min(gain, room);
    P.energy += g;
    P.meatEaten += g;
    P.energy -= 0.3 * dt * P.mass75; // bite effort
    this.ledger.predationDrained += drained;
    this.ledger.predationGain += g;
    // defensive spines injure attacker
    P.health -= V.genome.bio.defense * 0.06 * dt;
  }

  /** Rock mask dilated by 2 cells (> max segment radius + rock radius): a sample whose cell is 0 cannot touch a rock. */
  private rockNear: Uint8Array = new Uint8Array(0);
  private rockNearKey = '';
  private updateRockNear() {
    const w = this.world;
    const key = `${w.terrainVersion}|${w.GW}x${w.GH}`;
    if (key === this.rockNearKey && this.rockNear.length === w.rock.length) return;
    this.rockNearKey = key;
    const GW = w.GW, GH = w.GH;
    const m = new Uint8Array(GW * GH);
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
      if (!w.rock[gy * GW + gx]) continue;
      for (let y = Math.max(0, gy - 2); y <= Math.min(GH - 1, gy + 2); y++)
        for (let x = Math.max(0, gx - 2); x <= Math.min(GW - 1, gx + 2); x++) m[y * GW + x] = 1;
    }
    this.rockNear = m;
    // per cell, a lower bound on the distance from any point in the cell to the
    // nearest rock centre (searched 3 cells out; capped beyond that)
    const dist = new Float32Array(GW * GH).fill(3 * CELL);
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
      if (!w.rock[gy * GW + gx]) continue;
      const rx = (gx + 0.5) * CELL, ry = (gy + 0.5) * CELL;
      for (let y = Math.max(0, gy - 3); y <= Math.min(GH - 1, gy + 3); y++)
        for (let x = Math.max(0, gx - 3); x <= Math.min(GW - 1, gx + 3); x++) {
          const ddx = Math.max(0, x * CELL - rx, rx - (x + 1) * CELL);
          const ddy = Math.max(0, y * CELL - ry, ry - (y + 1) * CELL);
          const d = Math.sqrt(ddx * ddx + ddy * ddy) - 1e-3;
          if (d < dist[y * GW + x]) dist[y * GW + x] = d;
        }
    }
    this.rockDist = dist;
  }
  private rockDist: Float32Array = new Float32Array(0);

  private resolveStatic() {
    const w = this.world;
    const W = w.W, H = w.H;
    this.updateRockNear();
    const near = this.rockNear, rockDist = this.rockDist;
    const margin = 24;
    for (const o of this.organisms) {
      const b = o.body;
      // whole-organism early out: far from the world edge and no rock nearby
      const ext = o.bcr;
      const ox = o.bcx, oy = o.bcy;
      if (ox > ext + margin && ox < W - ext - margin && oy > ext + margin && oy < H - ext - margin) {
        let any = false;
        const gx0 = Math.max(0, Math.floor((ox - ext) / CELL)), gx1 = Math.min(w.GW - 1, Math.floor((ox + ext) / CELL));
        const gy0 = Math.max(0, Math.floor((oy - ext) / CELL)), gy1 = Math.min(w.GH - 1, Math.floor((oy + ext) / CELL));
        for (let gy = gy0; gy <= gy1 && !any; gy++) for (let gx = gx0; gx <= gx1; gx++) if (near[gy * w.GW + gx]) { any = true; break; }
        if (!any) continue;
      }
      for (let i = 0; i < b.n; i++) {
        const r = b.rad[i];
        const hl = b.len[i] * 0.5;
        const c = b.cs[i], s = b.sn[i];
        // segment early out: every sample lies within hl of the centre, so if the
        // centre cell's rock distance bound clears hl + r + rock radius and the
        // segment is inside the world, no sample can be pushed
        {
          const sx = b.x[i], sy = b.y[i], reach = hl + r;
          const sgx = Math.floor(sx / CELL), sgy = Math.floor(sy / CELL);
          if (sx - reach > 0 && sx + reach < W && sy - reach > 0 && sy + reach < H &&
              sgx >= 0 && sgy >= 0 && sgx < w.GW && sgy < w.GH && rockDist[sgy * w.GW + sgx] >= reach + ROCK_RADIUS) continue;
        }
        const samples = Math.max(2, Math.ceil(b.len[i] / (r * 1.5)) + 1);
        for (let k = 0; k < samples; k++) {
          const t = samples === 1 ? 0 : (k / (samples - 1)) * 2 - 1;
          const px = b.x[i] + c * hl * t, py = b.y[i] + s * hl * t;
          // world bounds
          let pushX = 0, pushY = 0;
          if (px < r) pushX = r - px; else if (px > W - r) pushX = W - r - px;
          if (py < r) pushY = r - py; else if (py > H - r) pushY = H - r - py;
          // rocks (each rock cell is a circle); skip samples with no rock within reach
          const sgx = Math.floor(px / CELL), sgy = Math.floor(py / CELL);
          const inGrid = sgx >= 0 && sgy >= 0 && sgx < w.GW && sgy < w.GH;
          if (inGrid && (!near[sgy * w.GW + sgx] || (pushX === 0 && pushY === 0 && rockDist[sgy * w.GW + sgx] >= r + ROCK_RADIUS))) {
            if (pushX !== 0 || pushY !== 0) {
              b.x[i] += pushX; b.y[i] += pushY;
              const pl = Math.hypot(pushX, pushY);
              const nx = pushX / pl, ny = pushY / pl;
              const vn = b.vx[i] * nx + b.vy[i] * ny;
              if (vn < 0) { b.vx[i] -= vn * nx; b.vy[i] -= vn * ny; }
              b.touch[i] += pl;
            }
            continue;
          }
          const cx0 = Math.floor((px - r - ROCK_RADIUS) / CELL), cx1 = Math.floor((px + r + ROCK_RADIUS) / CELL);
          const cy0 = Math.floor((py - r - ROCK_RADIUS) / CELL), cy1 = Math.floor((py + r + ROCK_RADIUS) / CELL);
          for (let gy = cy0; gy <= cy1; gy++) {
            if (gy < 0 || gy >= w.GH) continue;
            for (let gx = cx0; gx <= cx1; gx++) {
              if (gx < 0 || gx >= w.GW) continue;
              if (!w.rock[gy * w.GW + gx]) continue;
              const rx = (gx + 0.5) * CELL, ry = (gy + 0.5) * CELL;
              const dx = px + pushX - rx, dy = py + pushY - ry;
              const d = Math.hypot(dx, dy);
              const minD = r + ROCK_RADIUS;
              if (d < minD) {
                const nx = d > 1e-6 ? dx / d : 1, ny = d > 1e-6 ? dy / d : 0;
                pushX += nx * (minD - d);
                pushY += ny * (minD - d);
              }
            }
          }
          if (pushX !== 0 || pushY !== 0) {
            b.x[i] += pushX; b.y[i] += pushY;
            const pl = Math.hypot(pushX, pushY);
            const nx = pushX / pl, ny = pushY / pl;
            const vn = b.vx[i] * nx + b.vy[i] * ny;
            if (vn < 0) { b.vx[i] -= vn * nx; b.vy[i] -= vn * ny; }
            b.touch[i] += pl;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------- biology

  private biology(dt: number) {
    const w = this.world;
    const lab = this.isLab;
    const dead: Organism[] = [];
    const births: (() => void)[] = [];
    for (const o of this.organisms) {
      o.age += dt;
      const g = o.genome.bio;
      const move = o.moveAcc;
      o.moveAcc = 0;
      const ci = w.idx(o.x, o.y);
      const temp = w.temperatureAt(ci);
      const dev = Math.max(0, Math.abs(temp - g.tempOpt) - g.tempTol);
      const stress = ENERGY.stressCoef * dev * dev * o.mass75;
      o.stress = stress;
      const basal = o.basalRate;
      const upkeep = o.upkeepRate;
      // feeding actuator: output in [-1,1] mapped to an intake drive in [0,1]
      const feedDrive = clamp((o.feed + 0.6) / 1.6, 0, 1);
      const feedCost = feedDrive * ENERGY.feedCost;
      const sigCost = Math.max(0, o.signal) * ENERGY.signalCost;
      const spend = move + (basal + upkeep + stress + feedCost + sigCost) * dt;
      o.energyUsed += spend;
      this.secMoveEnergy += move;
      this.ledger.movement += move;
      this.ledger.basal += basal * dt;
      this.ledger.upkeep += (upkeep + sigCost) * dt;
      this.ledger.stress += stress * dt;
      this.ledger.feeding += feedCost * dt;
      // decayed attribution windows (~20 s)
      const decay = Math.exp(-dt / 20);
      o.drainStress = o.drainStress * decay + stress * dt;
      o.drainOther = o.drainOther * decay + (spend - stress * dt);
      const bud = o.budget;
      const k = 1 - Math.exp(-dt / 1.0);
      bud.basal += (basal - bud.basal) * k;
      bud.move += (move / dt - bud.move) * k;
      bud.neural += (upkeep - bud.neural) * k;
      bud.stress += (stress - bud.stress) * k;
      bud.sensor += (feedCost + sigCost - bud.sensor) * k;

      // signalling
      if (o.signal > 0) w.scent[ci] = Math.min(4, w.scent[ci] + o.signal * 1.5 * dt);

      // feeding at the mouth
      let intake = 0;
      if (feedDrive > 0 && (!lab || this.settings.lab.objective === 'target')) {
        const m = o.mouth();
        const plantEff = g.feedEff * (1 - 0.8 * g.diet);
        const meatEff = g.feedEff * (0.2 + 0.8 * g.diet);
        // the mouth draws from cells within reach of the head
        const reach = o.body.rad[0] + 6;
        let budgetPlant = ENERGY.plantRate * o.mass75 * feedDrive * dt;
        let budgetMeat = ENERGY.meatRate * o.mass75 * feedDrive * dt;
        w.forCells(m.x, m.y, reach + CELL * 0.5, (mi) => {
          if (w.rock[mi]) return;
          const room = o.Emax - o.energy;
          if (room <= 0) return;
          if (plantEff > 0.01 && budgetPlant > 0 && w.R[mi] > 0) {
            const take = Math.min(w.R[mi], budgetPlant, room / plantEff);
            w.R[mi] -= take;
            budgetPlant -= take;
            o.energy += take * plantEff;
            o.foodEaten += take * plantEff;
            intake += take * plantEff;
            this.ledger.plantEaten += take * plantEff;
          }
          const room2 = o.Emax - o.energy;
          if (room2 > 0 && budgetMeat > 0 && w.M[mi] > 0) {
            const take = Math.min(w.M[mi], budgetMeat, room2 / meatEff);
            w.M[mi] -= take;
            budgetMeat -= take;
            o.energy += take * meatEff;
            o.meatEaten += take * meatEff;
            intake += take * meatEff;
            this.ledger.meatEaten += take * meatEff;
          }
        });
      }
      // predation: bite another organism whose body is within reach of the mouth
      if (!lab && this.settings.predation && o.feed > 0.2 && g.diet >= 0.3) {
        const victim = this.preyAtMouth(o);
        if (victim) this.bite(o, victim, dt);
      }
            bud.intake += (intake / dt - bud.intake) * k;
      o.lastIntake = intake;

      if (lab) { o.energy = o.Emax; continue; }
      o.energy -= spend;

      // toxicity damage and slow healing
      const tox = w.tox[ci];
      if (tox > 0.01) o.health -= tox * (1 - g.toxResist) * 0.1 * dt;
      if (o.energy > o.Emax * 0.3 && o.health < 1) {
        o.health = Math.min(1, o.health + 0.01 * dt);
        o.energy -= 0.2 * dt * o.mass75;
      }

      // death
      let cause: DeathCause | null = null;
      if (o.health <= 0) cause = this.time - o.lastAttacked < 3 ? 'predation' : 'toxicity';
      else if (o.energy <= 0) {
        if (this.time - o.lastAttacked < 3) cause = 'predation';
        else cause = o.drainStress > o.drainOther ? 'stress' : 'starvation';
      } else if (o.age > g.lifespan && this.rng.chance(dt * (o.age - g.lifespan) / 60)) cause = 'age';
      if (cause) { o.cause = cause; dead.push(o); continue; }

      // developmental growth: juveniles grow toward adult size, paying build cost
      if (o.growth < 1) {
        const bs = birthSizeOf(o.genome);
        const goal = bs + (1 - bs) * Math.min(1, o.age / Math.max(1, g.maturity));
        if (goal - o.growth >= DEV_STEP || (goal >= 1 && o.growth < 1)) {
          const next = Math.min(1, goal, o.growth + DEV_STEP);
          const cost = Math.max(0, (o.body.massAt(o.genome, next) - o.mass)) * ENERGY.buildPerMass;
          if (o.energy - cost > o.Emax * 0.3) {
            o.energy -= cost;
            this.ledger.build += cost;
            o.setGrowth(next);
          }
        }
      }

      // reproduction
      if (o.repro > 0 && o.age > g.maturity && o.growth >= 1 && this.time - o.lastRepro > ENERGY.reproCooldown &&
        o.energy > g.reproThreshold * o.Emax && o.health > 0.5) {
        if (this.organisms.length + births.length >= this.settings.populationCap) { this.capBlocked = true; continue; }
        births.push(() => this.reproduce(o));
      }
    }
    for (const o of dead) this.kill(o, o.cause!);
    for (const b of births) b();
    // immigration (experimental rule, not natural selection)
    if (!lab && this.settings.immigration > 0 && this.organisms.length < this.settings.immigration) {
      this.immigrationTimer += dt;
      if (this.immigrationTimer > 2) {
        this.immigrationTimer = 0;
        const archs = this.settings.architectures.length ? this.settings.architectures : ARCHITECTURES;
        const g = randomGenome(this.rng.pick(archs), this.rng, this.ids, { tempCentre: this.tempShift() });
        const p = this.randomSpawnPoint();
        this.addOrganism(g, p.x, p.y, this.rng.range(-Math.PI, Math.PI), null, false, 0.6);
        this.log('system', 'Immigrant introduced', 'population below minimum (experimental rule)');
      }
    }
    if (this.organisms.length < this.settings.populationCap * 0.95) this.capBlocked = false;
  }

  reproduce(parent: Organism): Organism | null {
    if (!parent.alive) return null;
    const g = parent.genome.bio;
    let mate: Organism | null = null;
    if (this.settings.sexual) {
      const nbs = this.neighbors(parent.x, parent.y, 60, parent);
      for (const nb of nbs) {
        const m = nb.org;
        if (m.speciesId === parent.speciesId && m.repro > 0 && m.age > m.genome.bio.maturity && m.energy > m.Emax * m.genome.bio.reproThreshold * 0.6 && this.time - m.lastRepro > ENERGY.reproCooldown) { mate = m; break; }
      }
    }
    let childG: Genome;
    if (mate) {
      childG = crossover(parent.genome, mate.genome, this.rng, this.ids);
      // crossover then mutate
      childG = mutateGenome(childG, this.rng, this.ids, this.settings.mutation);
      childG.parentIds = [parent.genome.id, mate.genome.id];
      childG.generation = Math.max(parent.genome.generation, mate.genome.generation) + 1;
    } else {
      childG = mutateGenome(parent.genome, this.rng, this.ids, this.settings.mutation);
    }
    const dev = !!this.settings.development;
    if (dev) {
      // birth size is a developmental gene: inherited (from either parent under
      // sexual reproduction) and mutated only while developmental growth is on
      let bs = birthSizeOf(mate && this.rng.chance(0.5) ? mate.genome : childG);
      const ms = this.settings.mutation;
      if (this.rng.chance(0.08 * ms.rate)) {
        const old = bs;
        bs = clamp(bs + this.rng.gauss() * 0.03 * ms.intensity, BIRTH_SIZE_RANGE[0], BIRTH_SIZE_RANGE[1]);
        childG.mutations.push({ gene: 'dev.birthSize', delta: (bs - old) / old, kind: 'param' });
      }
      childG.birthSize = bs;
    }
    const scale = dev ? birthSizeOf(childG) : 1;
    const childMass = developedMass(childG, scale);
    let invest = parent.energy * g.offspringInvest;
    if (dev) invest = Math.min(invest, childG.bio.storage * ENERGY.storagePerMass * childMass);
    const build = childMass * ENERGY.buildPerMass;
    const payers = mate ? [parent, mate] : [parent];
    for (const p of payers) {
      if (p.energy - (invest + build) / payers.length < p.Emax * 0.25) return null;
    }
    for (const p of payers) {
      p.energy -= (invest + build) / payers.length;
      p.lastRepro = this.time;
      p.offspring++;
    }
    this.ledger.reproductionTransfer += invest;
    this.ledger.build += build;
    // place behind the parent
    const back = parent.body.extent() + 6;
    const ang = parent.heading + Math.PI + this.rng.range(-0.8, 0.8);
    const x = parent.x + Math.cos(ang) * back, y = parent.y + Math.sin(ang) * back;
    const child = this.addOrganism(childG, x, y, this.rng.range(-Math.PI, Math.PI), parent, false, 0, invest, mate, scale);
    this.secBirths++;
    this.totalBirths++;
    this.secMutations += childG.mutations.length;
    return child;
  }

  kill(o: Organism, cause: DeathCause, leaveCarcass = true) {
    if (!o.alive) return;
    this.trackForm(o, false);
    o.alive = false;
    o.cause = cause;
    o.deathTime = this.time;
    const idx = this.organisms.indexOf(o);
    if (idx >= 0) this.organisms.splice(idx, 1);
    this.byId.delete(o.id);
    if (leaveCarcass) {
      const carcass = o.mass * ENERGY.buildPerMass * 0.6 + Math.max(0, o.energy) * 0.5;
      this.world.addMeat(o.x, o.y, carcass, o.body.extent());
      this.ledger.carcass += carcass;
    }
    this.species.leave(o.speciesId, o.age, this.time);
    const sp = this.species.byId.get(o.speciesId);
    if (sp && sp.extinct && !this.isLab) this.log('extinction', `${sp.name} extinct`, `after ${(this.time - sp.founded).toFixed(0)} s, peak ${sp.peak}`);
    this.ancestry.markDeath(o.id, this.time, cause);
    this.secDeaths++;
    this.totalDeaths++;
    this.secCause[cause]++;
  }

  // ------------------------------------------------------------- stats

  private sampleStats() {
    const orgs = this.organisms;
    const n = orgs.length;
    let e = 0, age = 0, mass = 0, segs = 0, hid = 0, conn = 0, spd = 0, eff = 0, stress = 0, sensor = 0, diet = 0, maxGen = 0, birth = 0, tOpt = 0, tTol = 0;
    const dev = !!this.settings.development;
    const sp: Record<number, number> = {};
    const plans: Record<string, number> = { vermiform: 0, radial: 0, bilateral: 0, asymmetric: 0 };
    for (const o of orgs) {
      plans[o.genome.architecture] = (plans[o.genome.architecture] ?? 0) + 1;
      e += o.energy / o.Emax; age += o.age; mass += o.mass; segs += o.body.n;
      hid += o.genome.brain.hiddenIds.length; conn += o.brain.activeConnections; spd += o.speed; eff += o.effort;
      stress += o.stress; sensor += o.genome.bio.sensorRange; diet += o.genome.bio.diet;
      birth += dev ? birthSizeOf(o.genome) : 1;
      tOpt += o.genome.bio.tempOpt; tTol += o.genome.bio.tempTol;
      if (o.genome.generation > maxGen) maxGen = o.genome.generation;
      sp[o.speciesId] = (sp[o.speciesId] ?? 0) + 1;
      this.secDistance += 0;
    }
    let dist = 0;
    for (const o of orgs) dist += o.speed; // u/s summed ~ distance this second
    const div = this.diversity();
    const d = (v: number) => (n ? v / n : 0);
    const vals: Record<string, number> = {
      population: n, births: this.secBirths, deaths: this.secDeaths, species: Object.keys(sp).length,
      avgEnergy: d(e) * 100, avgAge: d(age), avgMass: d(mass), avgSegments: d(segs), avgHidden: d(hid),
      avgConnections: d(conn), avgSpeed: d(spd), avgEffort: d(eff), plant: this.world.totalPlant(), meat: this.world.totalMeat(),
      temperature: this.world.meanTemperature(), avgStress: d(stress), diversity: div,
      mutations: this.secBirths ? this.secMutations / this.secBirths : 0, avgSensor: d(sensor), avgDiet: d(diet),
      efficiency: dist > 0 ? this.secMoveEnergy / dist : 0, maxGen, light: this.world.daylight(),
      dStarvation: this.secCause.starvation, dStress: this.secCause.stress, dToxicity: this.secCause.toxicity,
      dPredation: this.secCause.predation, dAge: this.secCause.age,
      planVermiform: plans.vermiform, planRadial: plans.radial, planBilateral: plans.bilateral, planAsymmetric: plans.asymmetric,
      avgBirthSize: n ? birth / n : 0, avgTempOpt: d(tOpt), avgTempTol: d(tTol),
    };
    this.history.push(this.time, vals, sp);
    this.secBirths = 0; this.secDeaths = 0; this.secMutations = 0; this.secMoveEnergy = 0; this.secDistance = 0;
    this.secCause = { starvation: 0, stress: 0, toxicity: 0, predation: 0, age: 0 };
    // species aggregates
    const agg = new Map<number, { m: number; s: number; n: number }>();
    for (const o of orgs) {
      const a = agg.get(o.speciesId) ?? { m: 0, s: 0, n: 0 };
      a.m += o.mass; a.s += o.body.n; a.n++;
      agg.set(o.speciesId, a);
    }
    for (const [id, a] of agg) {
      const s = this.species.byId.get(id);
      if (s) { s.avgMass = a.m / a.n; s.avgSegments = a.s / a.n; }
    }
  }

  /** Mean genetic distance over random pairs (cheap estimate). */
  diversity(samples = 24): number {
    const n = this.organisms.length;
    if (n < 2) return 0;
    let s = 0;
    // use a dedicated rng so stats sampling does not perturb the simulation stream
    const r = this.statRng;
    for (let k = 0; k < samples; k++) {
      const a = this.organisms[Math.floor(r.next() * n)], b = this.organisms[Math.floor(r.next() * n)];
      if (a === b) continue;
      s += geneticDistance(a.genome, b.genome);
    }
    return s / samples;
  }
  private statRng = new Rng(12345);

  /** Periodic, infrequent upkeep: species representatives and ancestry pruning. */
  private maintenance() {
    // refresh representatives with a random current member, as in NEAT. A random
    // reference lets a drifting lineage split into new clusters; a medoid would
    // follow the lineage's centre and suppress speciation (measured: no splits in 1500 s).
    const members = new Map<number, Organism[]>();
    for (const o of this.organisms) {
      const l = members.get(o.speciesId);
      if (l) l.push(o); else members.set(o.speciesId, [o]);
    }
    for (const [id, l] of members) {
      const s = this.species.byId.get(id);
      if (!s) continue;
      const pick = l[Math.floor(this.statRng.next() * l.length)];
      s.representative = serializeGenome(pick.genome);
      let dsum = 0, dn = 0;
      for (let k = 0; k < Math.min(8, l.length); k++) {
        const a = l[Math.floor(this.statRng.next() * l.length)], b = l[Math.floor(this.statRng.next() * l.length)];
        if (a !== b) { dsum += geneticDistance(a.genome, b.genome); dn++; }
      }
      s.diversity = dn ? dsum / dn : 0;
    }
    this.ancestry.prune(this.organisms.map((o) => o.id));
  }

  // ================================================================ lab mode

  private initLab() {
    const L = this.settings.lab;
    this.labGeneration = 0;
    this.labTimer = 0;
    const archs = this.settings.architectures.length ? this.settings.architectures : ARCHITECTURES;
    const genomes: Genome[] = [];
    for (let k = 0; k < L.populationSize; k++) genomes.push(randomGenome(archs[k % archs.length], this.rng, this.ids));
    this.labTarget = { x: this.world.W * 0.82, y: this.world.H * 0.5 };
    if (L.objective === 'target') this.world.settings.regen = 0;
    this.placeLab(genomes, []);
  }

  /**
   * Target trials: a rich deposit inside a cone of food that thickens toward
   * it (like a chemotaxis assay), so the target can be smelt from every start
   * and moving up the gradient can be selected. The cone reaches 450 units, so
   * the two smell senses differ by about ten times more than with the earlier
   * arena-wide trail. Reset before every trial so earlier trials don't deplete it.
   */
  private paintTargetArena() {
    const w = this.world, t = this.labTarget;
    const reach = 450;
    for (let gy = 0; gy < w.GH; gy++) for (let gx = 0; gx < w.GW; gx++) {
      const i = gy * w.GW + gx;
      const d = Math.hypot((gx + 0.5) * CELL - t.x, (gy + 0.5) * CELL - t.y);
      w.R[i] = KMAX * Math.max(0, 1 - d / reach);
    }
    w.paintResource(t.x, t.y, 90, KMAX * 2, 1);
  }

  private placeLab(genomes: Genome[], parents: (Organism | null)[]) {
    // trial individuals are retired, not killed: no carcasses in the arena
    for (const o of this.organisms.slice()) this.kill(o, 'age', false);
    const n = genomes.length;
    const cols = Math.ceil(Math.sqrt(n * 1.5));
    const spacing = 150;
    const rows = Math.ceil(n / cols);
    const w = this.world;
    const x0 = w.W / 2 - ((cols - 1) * spacing) / 2;
    const y0 = w.H / 2 - ((rows - 1) * spacing) / 2;
    this.labHeading = this.rng.range(-Math.PI, Math.PI);
    this.labSpin.clear();
    const target = this.settings.lab.objective === 'target';
    if (target) this.paintTargetArena();
    this.labPair.clear();
    if (target) {
      // Each genome swims twice from the same start, 300 units from the target,
      // facing along the circle round it in opposite directions, and is scored
      // on the mean of the two trials. Any fixed swimming pattern then moves it
      // toward the target in one trial as much as away in the other, so only
      // behaviour guided by the senses scores. (A single shared start heading
      // let luck decide which swimmers did well.)
      genomes.forEach((g, k) => {
        const th = Math.PI + (n > 1 ? k / (n - 1) - 0.5 : 0) * 1.4;
        const x = this.labTarget.x + Math.cos(th) * 300, y = this.labTarget.y + Math.sin(th) * 300;
        const pair = [th + Math.PI / 2, th - Math.PI / 2].map((h, j) => this.addOrganism(j ? cloneGenome(g) : g, x, y, h, parents[k] ?? null, false, 1));
        for (const o of pair) { const c = o.body.com({ x: 0, y: 0 }); o.startX = c.x; o.startY = c.y; this.labSpin.set(o.id, 0); }
        this.labPair.set(pair[0].id, pair[1].id); this.labPair.set(pair[1].id, pair[0].id);
      });
      return;
    }
    genomes.forEach((g, k) => {
      let x = x0 + (k % cols) * spacing, y = y0 + Math.floor(k / cols) * spacing;
      const o = this.addOrganism(g, x, y, this.labHeading, parents[k] ?? null, false, 1);
      const c = o.body.com({ x: 0, y: 0 });
      o.startX = c.x; o.startY = c.y;
      this.labSpin.set(o.id, 0);
    });
  }

  labFitness(o: Organism): { fitness: number; dist: number; energy: number } {
    const L = this.settings.lab;
    const c = o.body.com({ x: 0, y: 0 });
    const disp = Math.hypot(c.x - o.startX, c.y - o.startY);
    const spin = this.labSpin.get(o.id) ?? 0;
    let fitness: number;
    if (L.objective === 'efficiency') fitness = (disp / (o.energyUsed + 1)) * 100 - L.spinPenalty * spin * 0.1;
    else if (L.objective === 'target') {
      const d0 = Math.hypot(o.startX - this.labTarget.x, o.startY - this.labTarget.y);
      const d1 = Math.hypot(c.x - this.labTarget.x, c.y - this.labTarget.y);
      fitness = (d0 - d1) + o.foodEaten * 0.5 - L.energyPenalty * o.energyUsed;
    } else fitness = disp - L.energyPenalty * o.energyUsed - L.spinPenalty * spin;
    return { fitness, dist: disp, energy: o.energyUsed };
  }

  private labTick(dt: number) {
    for (const o of this.organisms) this.labSpin.set(o.id, (this.labSpin.get(o.id) ?? 0) + Math.abs(o.body.w[0]) * dt / (Math.PI * 2));
    this.labTimer += dt;
    if (this.labTimer < this.settings.lab.evalTime) return;
    this.labTimer = 0;
    this.labNextGeneration();
  }

  labNextGeneration() {
    const L = this.settings.lab;
    let scored = this.organisms.map((o) => ({ o, ...this.labFitness(o) }));
    if (this.labPair.size) {
      // paired target trials: score each genome once, on the mean of its two trials
      const byId = new Map(scored.map((x) => [x.o.id, x]));
      scored = scored.filter((x) => (this.labPair.get(x.o.id) ?? -1) > x.o.id && byId.has(this.labPair.get(x.o.id)!)).map((x) => {
        const y = byId.get(this.labPair.get(x.o.id)!)!;
        return { ...x, fitness: (x.fitness + y.fitness) / 2, dist: (x.dist + y.dist) / 2, energy: (x.energy + y.energy) / 2 };
      });
    }
    scored.sort((a, b) => b.fitness - a.fitness);
    if (!scored.length) {
      // Every trial individual died (or was removed): rather than stall with an
      // empty arena, run the generation again from fresh random genomes.
      const archs = this.settings.architectures.length ? this.settings.architectures : ARCHITECTURES;
      const genomes: Genome[] = [];
      for (let k = 0; k < L.populationSize; k++) genomes.push(randomGenome(archs[k % archs.length], this.rng, this.ids));
      this.log('system', 'Laboratory reseeded', 'no individual completed the trial');
      this.placeLab(genomes, []);
      return;
    }
    const fits = scored.map((s) => s.fitness);
    const mean = fits.reduce((a, b) => a + b, 0) / fits.length;
    const median = fits[Math.floor(fits.length / 2)];
    this.labStats.push({ generation: this.labGeneration, best: fits[0], mean, median, bestId: scored[0].o.id, bestDistance: scored[0].dist, bestEnergy: scored[0].energy });
    if (fits[0] > this.labBestEver.fitness) {
      this.labBestEver = { fitness: fits[0], genome: serializeGenome(scored[0].o.genome), generation: this.labGeneration };
      this.ancestry.protectedIds.add(scored[0].o.id);
    }
    // selection
    const next: Genome[] = [];
    const parents: (Organism | null)[] = [];
    for (let k = 0; k < Math.min(L.elitism, scored.length); k++) {
      const g = cloneGenome(scored[k].o.genome);
      g.id = this.ids.nextGenomeId();
      g.parentIds = [scored[k].o.genome.id];
      g.generation = scored[k].o.genome.generation + 1;
      g.mutations = [];
      next.push(g);
      parents.push(scored[k].o);
    }
    const tour = () => {
      let best = scored[Math.floor(this.rng.next() * scored.length)];
      for (let t = 1; t < L.tournament; t++) {
        const c = scored[Math.floor(this.rng.next() * scored.length)];
        if (c.fitness > best.fitness) best = c;
      }
      return best.o;
    };
    while (next.length < L.populationSize) {
      const p = tour();
      let g: Genome;
      if (L.crossover && this.rng.chance(0.5)) {
        const q = tour();
        g = crossover(p.genome, q.genome, this.rng, this.ids);
        g = mutateGenome(g, this.rng, this.ids, this.settings.mutation);
      } else g = mutateGenome(p.genome, this.rng, this.ids, this.settings.mutation);
      next.push(g);
      parents.push(p);
    }
    this.labGeneration++;
    this.placeLab(next, parents);
    this.ancestry.prune(this.organisms.map((o) => o.id));
  }

  // ================================================================ interventions

  triggerEvent(type: EventType, x: number, y: number, radius = 160, manual = true) {
    const ev = this.world.triggerEvent(type, x, y, this.rng, radius);
    const info = EVENT_INFO[type];
    if (manual) this.intervention(`Event: ${info.label}`, info.local ? `at ${x.toFixed(0)}, ${y.toFixed(0)} r=${radius}` : 'global', info.local ? x : undefined, info.local ? y : undefined);
    else this.log('event', info.label, 'scheduled by preset', info.local ? x : undefined, info.local ? y : undefined);
    return ev;
  }

  spawn(kind: 'random' | 'clone' | 'genome', x: number, y: number, opts: { sourceId?: number; genome?: Genome; arch?: string; count?: number; label?: string } = {}): Organism[] {
    const out: Organism[] = [];
    const count = clamp(opts.count ?? 1, 1, 50);
    for (let k = 0; k < count; k++) {
      let g: Genome | null = null;
      if (kind === 'random') {
        const arch = (ARCHITECTURES.includes(opts.arch as Architecture) ? opts.arch : this.rng.pick(ARCHITECTURES)) as Architecture;
        g = randomGenome(arch, this.rng, this.ids, { tempCentre: this.tempShift() });
      } else if (kind === 'clone') {
        const src = opts.sourceId ? (this.byId.get(opts.sourceId)?.genome ?? this.ancestry.get(opts.sourceId)?.genome) : undefined;
        if (!src) break;
        g = cloneGenome(src);
        g.id = this.ids.nextGenomeId();
        g.parentIds = [src.id];
        g.mutations = [];
      } else if (kind === 'genome' && opts.genome && isGenomeLike(opts.genome)) {
        g = cloneGenome(opts.genome);
        g.id = this.ids.nextGenomeId();
        g.mutations = [];
        // innovation ids from another experiment may collide; keep them (they only
        // affect distance comparisons) but ensure validity
        validateGenome(g, this.rng, this.ids);
      }
      if (!g) break;
      g.engineered = kind === 'genome' && !!opts.genome?.engineered;
      const jx = count > 1 ? this.rng.range(-40, 40) : 0, jy = count > 1 ? this.rng.range(-40, 40) : 0;
      out.push(this.addOrganism(g, x + jx, y + jy, this.rng.range(-Math.PI, Math.PI), null, true, 0.7));
    }
    if (out.length) this.intervention(`Spawn: ${opts.label ?? kind}`, `${out.length} organism${out.length > 1 ? 's' : ''} (${out.map((o) => specimenCode(o.id)).slice(0, 3).join(', ')}${out.length > 3 ? '…' : ''})`, x, y);
    return out;
  }

  // ================================================================ snapshots

  buildFrame(): { creatures: Float32Array; segments: Float32Array; count: number } {
    const orgs = this.organisms;
    let segTotal = 0;
    for (const o of orgs) segTotal += o.body.n;
    const cr = new Float32Array(orgs.length * CS);
    const sg = new Float32Array(segTotal * SS);
    let si = 0;
    orgs.forEach((o, k) => {
      const c = k * CS;
      const b = o.body;
      const sp = this.species.byId.get(o.speciesId);
      cr[c + CF.id] = o.id;
      cr[c + CF.segStart] = si;
      cr[c + CF.segCount] = b.n;
      cr[c + CF.speciesHue] = sp ? sp.hue : 0;
      cr[c + CF.energy] = clamp(o.energy / o.Emax, 0, 1);
      cr[c + CF.gen] = o.genome.generation;
      cr[c + CF.hue] = o.genome.look.hue;
      cr[c + CF.sat] = o.genome.look.sat;
      cr[c + CF.light] = o.genome.look.light;
      cr[c + CF.transl] = o.genome.look.translucency;
      let flags = 0;
      if (o.manual) flags |= FLAG.manual;
      if (this.ancestry.bookmarked.has(o.id)) flags |= FLAG.bookmarked;
      if (this.time - o.lastAttacked < 0.5) flags |= FLAG.attacked;
      if (o.lastIntake > 0) flags |= FLAG.feeding;
      if (o.genome.engineered) flags |= FLAG.engineered;
      if (this.time - o.lastRepro < 1) flags |= FLAG.reproducing;
      cr[c + CF.flags] = flags;
      cr[c + CF.diet] = o.genome.bio.diet;
      for (let i = 0; i < b.n; i++) {
        const s = si * SS;
        sg[s + SF.x] = b.x[i];
        sg[s + SF.y] = b.y[i];
        sg[s + SF.a] = b.a[i];
        sg[s + SF.len] = b.len[i];
        sg[s + SF.rad] = b.rad[i];
        sg[s + SF.torque] = i > 0 && b.maxT[i] > 0 ? b.torque[i] / b.maxT[i] : (o.brain.hidden.length ? Math.abs(o.brain.hidden[0]) : 0);
        sg[s + SF.touch] = Math.min(1, b.touch[i] * 0.3);
        sg[s + SF.pattern] = o.genome.look.pattern;
        si++;
      }
    });
    return { creatures: cr, segments: sg, count: orgs.length };
  }

  hud(speed: number, achieved: number, sps: number): Hud {
    let e = 0, maxGen = 0, genSum = 0, bodies = 0, act = 0;
    for (const o of this.organisms) { e += o.energy / o.Emax; maxGen = Math.max(maxGen, o.genome.generation); genSum += o.genome.generation; bodies += o.body.n; act += o.effort; }
    const n = this.organisms.length;
    return {
      time: this.time, population: n, maxGen, meanGen: n ? genSum / n : 0,
      species: this.species.living().length, energyAvg: n ? e / n : 0,
      daylight: this.world.daylight(), season: this.world.seasonName(), temperature: this.world.meanTemperature(),
      mode: this.settings.mode, speed, achievedSpeed: achieved, stepsPerSec: sps, physMs: this.physMs, neuralMs: this.neuralMs,
      bodies, capBlocked: this.capBlocked, plant: this.world.totalPlant(),
      innovation: this.innovations.length ? { n: this.innovations.length, text: this.innovations[this.innovations.length - 1].text, orgId: this.innovations[this.innovations.length - 1].origin } : undefined,
      births: this.totalBirths, deaths: this.totalDeaths, activity: n ? act / n : 0, plantCapacity: this.world.totalCapacity(),
      lab: this.isLab ? { generation: this.labGeneration, timeLeft: this.settings.lab.evalTime - this.labTimer, best: this.labStats.length ? this.labStats[this.labStats.length - 1].best : 0, bestEver: this.labBestEver.fitness } : undefined,
      name: this.settings.name, preset: this.settings.preset, seed: this.settings.seed,
    };
  }

  detail(id: number, includeGenome: boolean): DetailMsg | null {
    const o = this.byId.get(id);
    const rec = this.ancestry.get(id);
    if (!o) {
      if (!rec) return null;
      // preserved specimen record (dead)
      const sp = this.species.byId.get(rec.speciesId);
      return {
        type: 'detail', id, alive: false, code: specimenCode(id), speciesId: rec.speciesId, speciesName: sp?.name ?? '—', speciesHue: sp?.hue ?? 0,
        generation: rec.generation, age: rec.died >= 0 ? rec.died - rec.born : this.time - rec.born, energy: 0, Emax: 1, health: 0, speed: 0,
        distance: 0, energyUsed: 0, foodEaten: 0, meatEaten: 0, offspring: rec.offspring, stress: 0, mass: rec.mass, length: 0,
        cause: rec.cause ? CAUSE_LABEL[rec.cause] : null, manual: rec.manual, bookmarked: this.ancestry.bookmarked.has(id), parentId: rec.parentId,
        budget: { basal: 0, move: 0, neural: 0, sensor: 0, stress: 0, intake: 0 }, inputs: [], hidden: [], outputs: [], joints: [], segs: [], com: { x: 0, y: 0 },
        temperature: 0, feed: 0, effort: 0,
        genome: includeGenome ? rec.genome : undefined,
        parentGenome: includeGenome ? (rec.parentId ? this.ancestry.get(rec.parentId)?.genome ?? null : null) : undefined,
      };
    }
    const b = o.body;
    const sp = this.species.byId.get(o.speciesId);
    const joints = [];
    for (let i = 1; i < b.n; i++) joints.push({ angle: b.jointAngle(i), target: b.target[i], torque: b.torque[i], maxT: b.maxT[i], range: b.range[i] });
    const segs = [];
    for (let i = 0; i < b.n; i++) segs.push({ x: b.x[i], y: b.y[i], a: b.a[i], len: b.len[i], rad: b.rad[i], vx: b.vx[i], vy: b.vy[i], touch: b.touch[i] });
    const parentRec = rec && rec.parentId ? this.ancestry.get(rec.parentId) : undefined;
    const d: DetailMsg = {
      type: 'detail', id, alive: true, code: specimenCode(id), speciesId: o.speciesId, speciesName: sp?.name ?? '—', speciesHue: sp?.hue ?? 0,
      generation: o.genome.generation, age: o.age, growth: o.growth, energy: o.energy, Emax: o.Emax, health: o.health, speed: o.speed,
      distance: o.distance, energyUsed: o.energyUsed, foodEaten: o.foodEaten, meatEaten: o.meatEaten, offspring: o.offspring,
      stress: o.stress, mass: o.mass, length: o.length(), cause: null, manual: o.manual, bookmarked: this.ancestry.bookmarked.has(id),
      parentId: rec?.parentId ?? 0, budget: { ...o.budget },
      inputs: Array.from(o.brain.input), hidden: Array.from(o.brain.hidden), outputs: Array.from(o.brain.output),
      joints, segs, com: b.com({ x: 0, y: 0 }), temperature: this.world.temperature(o.x, o.y), feed: o.feed, effort: o.effort,
    };
    if (includeGenome) {
      d.genome = serializeGenome(o.genome);
      d.parentGenome = parentRec ? parentRec.genome : null;
      d.similarityToParent = parentRec ? Math.max(0, 1 - geneticDistance(o.genome, parentRec.genome) / 2.4) : undefined;
    }
    return d;
  }

  /** Organism nearest to a point (for picking). */
  pick(x: number, y: number, radius: number): number {
    let best = 0, bestD = radius;
    for (const o of this.organisms) {
      const b = o.body;
      for (let i = 0; i < b.n; i++) {
        const d = Math.hypot(b.x[i] - x, b.y[i] - y) - b.rad[i] - b.len[i] * 0.3;
        if (d < bestD) { bestD = d; best = o.id; }
      }
    }
    return best;
  }

  measure(x: number, y: number, radius: number) {
    const w = this.world;
    let plant = 0, cells = 0, tempSum = 0, tox = 0, resist = 0;
    w.forCells(x, y, radius, (i) => { plant += w.R[i]; cells++; tempSum += w.temperatureAt(i); tox += w.tox[i]; resist += w.resist[i]; });
    const nb = this.organisms.filter((o) => Math.hypot(o.x - x, o.y - y) <= radius);
    const area = Math.PI * radius * radius;
    return {
      radius, area, plantDensity: cells ? plant / (cells * CELL * CELL) * 1000 : 0, plantTotal: plant,
      population: nb.length, popDensity: (nb.length / area) * 1e5, meanTemp: cells ? tempSum / cells : 0,
      meanTox: cells ? tox / cells : 0, meanResist: cells ? resist / cells : 0,
    };
  }

  region(x0: number, y0: number, x1: number, y1: number) {
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    const sel = this.organisms.filter((o) => o.x >= ax && o.x <= bx && o.y >= ay && o.y <= by);
    const bySp = new Map<number, number>();
    for (const o of sel) bySp.set(o.speciesId, (bySp.get(o.speciesId) ?? 0) + 1);
    const avg = (f: (o: Organism) => number) => (sel.length ? sel.reduce((s, o) => s + f(o), 0) / sel.length : 0);
    return {
      count: sel.length,
      ids: sel.slice(0, 200).map((o) => o.id),
      species: Array.from(bySp.entries()).map(([id, n]) => ({ id, n, name: this.species.byId.get(id)?.name ?? '—', hue: this.species.byId.get(id)?.hue ?? 0 })).sort((a, b) => b.n - a.n),
      meanEnergy: avg((o) => o.energy / o.Emax), meanMass: avg((o) => o.mass), meanSegments: avg((o) => o.body.n),
      meanSpeed: avg((o) => o.speed), meanGen: avg((o) => o.genome.generation), meanAge: avg((o) => o.age),
      meanDiet: avg((o) => o.genome.bio.diet), meanConnections: avg((o) => connectionCount(o.genome.brain)),
    };
  }

  /** Identify a genuinely interesting organism for observation mode (no fabrication). */
  interestingTarget(): { id: number; reason: string } | null {
    if (!this.organisms.length) return null;
    const recent = this.organisms.filter((o) => o.age < 4 && o.genome.generation > 0);
    const r = this.statRng.next();
    if (r < 0.3 && recent.length) return { id: recent[Math.floor(this.statRng.next() * recent.length)].id, reason: 'Recent birth' };
    if (r < 0.5) {
      // rare morphology: segment count least common in population
      const counts = new Map<number, number>();
      for (const o of this.organisms) counts.set(o.body.n, (counts.get(o.body.n) ?? 0) + 1);
      let rare = -1, rc = Infinity;
      for (const [k, c] of counts) if (c < rc) { rc = c; rare = k; }
      const cand = this.organisms.filter((o) => o.body.n === rare);
      if (cand.length && rc <= Math.max(2, this.organisms.length * 0.05)) return { id: cand[0].id, reason: `Rare morphology (${rare} segments)` };
    }
    if (r < 0.75) {
      const moving = this.organisms.filter((o) => o.distance > 20 && o.energyUsed > 0);
      if (moving.length) {
        moving.sort((a, b) => b.distance / b.energyUsed - a.distance / a.energyUsed);
        return { id: moving[0].id, reason: 'Unusually efficient mover' };
      }
    }
    const youngSpecies = this.species.living().sort((a, b) => b.founded - a.founded)[0];
    if (youngSpecies && this.time - youngSpecies.founded < 120) {
      const m = this.organisms.find((o) => o.speciesId === youngSpecies.id);
      if (m) return { id: m.id, reason: `Recently formed cluster ${youngSpecies.name}` };
    }
    const fastest = this.organisms.reduce((a, b) => (b.speed > a.speed ? b : a));
    return { id: fastest.id, reason: 'Fastest organism' };
  }

  // ================================================================ settings

  setSetting(key: string, value: unknown) {
    const s = this.settings as unknown as Record<string, unknown>;
    const path = key.split('.');
    let obj: Record<string, unknown> = s;
    for (let i = 0; i < path.length - 1; i++) obj = obj[path[i]] as Record<string, unknown>;
    const last = path[path.length - 1];
    const old = obj[last];
    obj[last] = value;
    if (key.startsWith('world.')) (this.world.settings as unknown as Record<string, unknown>)[last] = value;
    if (key === 'speciesThreshold') this.species.threshold = value as number;
    if (key === 'plasticity') for (const o of this.organisms) o.brain.plasticity = value ? PLASTICITY_RATE : 0;
    if (key === 'feathering') for (const o of this.organisms) o.body.setFeathering(value !== false);
    if (key === 'cpg') for (const o of this.organisms) o.cpg = !!value;
    if (key === 'lab.objective' && this.isLab && old !== value && (old === 'target' || value === 'target')) {
      // target trials use a different arena and paired starts: restart the
      // current generation in it right away, one entry per genome
      this.world.settings.regen = value === 'target' ? 0 : this.settings.world.regen;
      const seen = new Set<number>();
      const genomes: Genome[] = [], parents: Organism[] = [];
      for (const o of this.organisms) {
        const twin = this.labPair.get(o.id);
        if (twin !== undefined && seen.has(twin)) continue;
        seen.add(o.id);
        const g = cloneGenome(o.genome); g.id = this.ids.nextGenomeId(); g.mutations = [];
        genomes.push(g); parents.push(o);
      }
      this.labTimer = 0;
      this.placeLab(genomes, parents);
    }
    this.intervention('Setting changed', `${key}: ${fmtVal(old)} → ${fmtVal(value)}`);
  }

  // ================================================================ persistence

  serialize() {
    return {
      format: 'evolution-experiment',
      version: SAVE_VERSION,
      savedAt: Date.now(),
      settings: this.settings,
      rng: this.rng.getState(),
      statRng: this.statRng.getState(),
      ids: { genome: this.ids.genome, innovation: this.ids.innovation, neuron: this.ids.neuron },
      time: this.time,
      stepCount: this.stepCount,
      nextOrgId: this.nextOrgId,
      world: this.world.serialize(),
      organisms: this.organisms.map((o) => ({
        id: o.id, genome: serializeGenome(o.genome, true),
        body: { x: Array.from(o.body.x), y: Array.from(o.body.y), a: Array.from(o.body.a), vx: Array.from(o.body.vx), vy: Array.from(o.body.vy), w: Array.from(o.body.w) },
        hidden: Array.from(o.brain.hidden),
        energy: o.energy, health: o.health, age: o.age, speciesId: o.speciesId, birthTime: o.birthTime, lastRepro: o.lastRepro, phase: o.phase,
        manual: o.manual, distance: o.distance, energyUsed: o.energyUsed, foodEaten: o.foodEaten, meatEaten: o.meatEaten, offspring: o.offspring,
        startX: o.startX, startY: o.startY,
        rt: {
          target: Array.from(o.body.target), input: Array.from(o.brain.input), output: Array.from(o.brain.output),
          effort: o.effort, feed: o.feed, repro: o.repro, signal: o.signal, stress: o.stress,
          lastAttacked: o.lastAttacked, attackedBy: o.attackedBy, lastIntake: o.lastIntake, speed: o.speed,
          moveAcc: o.moveAcc,
          prevHidden: Array.from(o.brain.prevHidden), resistance: o.body.resistance, torque: Array.from(o.body.torque), touch: Array.from(o.body.touch),
          lastWork: o.body.lastWork, lastEffort: o.body.lastEffort, drainOther: o.drainOther, drainStress: o.drainStress, growth: o.growth,
          ...(o.brain.plasticState() ? { plastic: o.brain.plasticState() } : {}),
        },
      })),
      immigrationTimer: this.immigrationTimer,
      forms: Array.from(this.forms.entries()),
      innovations: this.innovations,
      species: this.species.serialize(),
      // living organisms' genomes are already stored above: don't store them twice
      // and dead ancestors' genomes are stored as changes from their parent's genome
      ancestry: this.serializeAncestry(),
      history: this.history.serialize(),
      interventions: this.interventions,
      timeline: this.timeline,
      milestones: this.milestones,
      ledger: this.ledger,
      scheduledDone: Array.from(this.scheduledDone),
      lab: { spin: Array.from(this.labSpin.entries()), generation: this.labGeneration, timer: this.labTimer, stats: this.labStats, bestEver: this.labBestEver, heading: this.labHeading, target: this.labTarget, pair: Array.from(this.labPair.entries()) },
    };
  }

  /**
   * Ancestry records for a save. Living organisms' genomes are stored with the
   * organisms, so their records carry none. A dead ancestor whose parent's
   * record is also in the save is stored as a patch against the parent's
   * record genome (`gd`), which
   * makes a long run's ancestry several times smaller. Restores exactly.
   */
  private serializeAncestry() {
    const a = this.ancestry.serialize();
    const norm = new Map<number, unknown>();
    const plain = (id: number): unknown => {
      let v = norm.get(id);
      if (v === undefined) {
        // the record's rounded copy (also what a living organism's record is rebuilt to on load)
        const g = this.ancestry.get(id)?.genome;
        if (!g) return undefined;
        v = JSON.parse(JSON.stringify(g));
        norm.set(id, v);
      }
      return v;
    };
    const records: (LineageRecord & { gd?: [number, PatchOp[]] })[] = a.records.map((r) => {
      if (this.byId.has(r.id)) return { ...r, genome: null as unknown as Genome };
      if (!r.genome || !r.parentId) return r;
      const base = plain(r.parentId);
      if (base === undefined) return r;
      try {
        const ops = diffJSON(base, plain(r.id));
        return { ...r, genome: null as unknown as Genome, gd: [r.parentId, ops] };
      } catch { return r; }
    });
    return { ...a, records };
  }

  /** Rebuilds delta-coded ancestry genomes (see serializeAncestry) in place. */
  private static resolveAncestryDeltas(d: ReturnType<Simulation['serialize']>) {
    const recs = d.ancestry?.records as (LineageRecord & { gd?: [number, PatchOp[]] })[] | undefined;
    if (!recs || !recs.some((r) => r.gd)) return;
    const genomes = new Map<number, unknown>();
    for (const o of d.organisms) if (isGenomeLike(o.genome)) genomes.set(o.id, serializeGenome(o.genome));
    for (const r of recs) if (r.genome) genomes.set(r.id, r.genome);
    // parents almost always have lower ids, so one ordered pass usually resolves everything
    let pending = recs.filter((r) => r.gd).sort((x, y) => x.id - y.id);
    while (pending.length) {
      const next: typeof pending = [];
      for (const r of pending) {
        const base = genomes.get(r.gd![0]);
        if (base === undefined) { next.push(r); continue; }
        r.genome = applyPatch(base, r.gd![1]) as Genome;
        delete r.gd;
        genomes.set(r.id, r.genome);
      }
      if (next.length === pending.length) throw new Error('Save file is incomplete or corrupted (missing ancestral genome).');
      pending = next;
    }
  }

  static deserialize(raw: unknown): Simulation {
    const d = raw as ReturnType<Simulation['serialize']>;
    if (!d || typeof d !== 'object' || d.format !== 'evolution-experiment') throw new Error('Not an EVOLUTION experiment file.');
    if (typeof d.version !== 'number' || d.version > SAVE_VERSION) throw new Error(`Save format v${d.version} is newer than this application supports (v${SAVE_VERSION}).`);
    if (!d.settings || !d.world || !Array.isArray(d.organisms)) throw new Error('Save file is incomplete or corrupted.');
    const sim = new Simulation(d.settings, { empty: true });
    sim.rng.setState(d.rng);
    if (d.statRng) sim.statRng.setState(d.statRng);
    sim.ids.genome = d.ids.genome; sim.ids.innovation = d.ids.innovation; sim.ids.neuron = d.ids.neuron;
    sim.time = d.time; sim.stepCount = d.stepCount; sim.nextOrgId = d.nextOrgId;
    sim.world = World.deserialize(d.world);
    sim.species = SpeciesRegistry.deserialize(d.species);
    Simulation.resolveAncestryDeltas(d);
    sim.ancestry = Ancestry.deserialize(d.ancestry);
    sim.history = History.deserialize(d.history);
    sim.interventions = d.interventions ?? [];
    sim.timeline = d.timeline ?? [];
    sim.milestones = d.milestones ?? [];
    if (d.ledger) sim.ledger = d.ledger;
    sim.scheduledDone = new Set(d.scheduledDone ?? []);
    sim.immigrationTimer = d.immigrationTimer ?? 0;
    sim.innovations = d.innovations ?? [];
    if (d.forms) sim.forms = new Map(d.forms);
    if (d.lab) {
      sim.labGeneration = d.lab.generation; sim.labTimer = d.lab.timer; sim.labStats = d.lab.stats ?? [];
      sim.labBestEver = d.lab.bestEver ?? { fitness: -Infinity, genome: null, generation: 0 };
      if (sim.labBestEver.fitness === null) sim.labBestEver.fitness = -Infinity;
      sim.labSpin = new Map(d.lab.spin ?? []);
      sim.labHeading = d.lab.heading ?? 0; sim.labTarget = d.lab.target ?? { x: 0, y: 0 }; sim.labPair = new Map(d.lab.pair ?? []);
    }
    for (const s of d.organisms) {
      if (!isGenomeLike(s.genome)) continue;
      validateGenome(s.genome, sim.rng, sim.ids);
      const o = new Organism(s.id, s.genome, s.body.x[0], s.body.y[0], s.body.a[0], s.energy, s.birthTime, typeof s.rt?.growth === 'number' ? s.rt.growth : 1);
      if (sim.settings.feathering === false) o.body.setFeathering(false);
      if (sim.settings.cpg) o.cpg = true;
      if (s.body.x.length === o.body.n) {
        o.body.x.set(s.body.x); o.body.y.set(s.body.y); o.body.a.set(s.body.a);
        o.body.vx.set(s.body.vx); o.body.vy.set(s.body.vy); o.body.w.set(s.body.w);
        o.body.updateTrig();
      }
      if (s.hidden?.length === o.brain.hidden.length) o.brain.hidden.set(s.hidden);
      o.energy = s.energy; o.health = s.health; o.age = s.age; o.speciesId = s.speciesId; o.lastRepro = s.lastRepro; o.phase = s.phase;
      o.manual = s.manual; o.distance = s.distance; o.energyUsed = s.energyUsed; o.foodEaten = s.foodEaten; o.meatEaten = s.meatEaten ?? 0; o.offspring = s.offspring;
      o.startX = s.startX ?? o.x; o.startY = s.startY ?? o.y;
      o.resetOdometry();
      const rt = s.rt;
      if (rt) {
        if (rt.target?.length === o.body.n) o.body.target.set(rt.target);
        if (rt.input?.length === o.brain.input.length) o.brain.input.set(rt.input);
        if (rt.output?.length === o.brain.output.length) o.brain.output.set(rt.output);
        o.effort = rt.effort; o.feed = rt.feed; o.repro = rt.repro; o.signal = rt.signal; o.stress = rt.stress;
        o.lastAttacked = rt.lastAttacked; o.attackedBy = rt.attackedBy; o.lastIntake = rt.lastIntake; o.speed = rt.speed;
        o.moveAcc = rt.moveAcc ?? 0;
        if (rt.prevHidden?.length === o.brain.prevHidden.length) o.brain.prevHidden.set(rt.prevHidden);
        if (Array.isArray(rt.plastic)) o.brain.restorePlastic(rt.plastic);
        if (rt.torque?.length === o.body.n) o.body.torque.set(rt.torque);
        if (rt.touch?.length === o.body.n) o.body.touch.set(rt.touch);
        if (typeof rt.resistance === 'number') o.body.resistance = rt.resistance;
        o.body.lastWork = rt.lastWork ?? 0; o.body.lastEffort = rt.lastEffort ?? 0;
        o.drainOther = rt.drainOther ?? 0; o.drainStress = rt.drainStress ?? 0;
      }
      if (sim.settings.plasticity) o.brain.plasticity = PLASTICITY_RATE;
      sim.organisms.push(o);
      sim.byId.set(o.id, o);
      const rec = sim.ancestry.get(o.id);
      // records hold the rounded copy made at birth (see addRecord), not the exact genome
      if (rec && !rec.genome) rec.genome = serializeGenome(o.genome);
      if (sim.isLab && !sim.labSpin.has(o.id)) sim.labSpin.set(o.id, 0);
    }
    if (!d.forms) for (const o of sim.organisms) {
      const key = o.formKey = formKey(o.genome);
      const f = sim.forms.get(key) ?? { first: sim.time, origin: o.id, living: 0, peak: 0, reported: true };
      f.living++; f.peak = Math.max(f.peak, f.living);
      sim.forms.set(key, f);
    }
    return sim;
  }
}

/** Coarse structural signature of a body plan: segments, branch points, depth. */
export function formKey(g: Genome): string {
  const kids = new Map<number, number>();
  const depth = new Map<number, number>();
  let maxDepth = 0;
  // parents always precede children in the segment list (parent is an index)
  g.segments.forEach((sgm, i) => {
    if (sgm.parent >= 0) kids.set(sgm.parent, (kids.get(sgm.parent) ?? 0) + 1);
    const d = sgm.parent >= 0 ? (depth.get(sgm.parent) ?? 0) + 1 : 0;
    depth.set(i, d);
    if (d > maxDepth) maxDepth = d;
  });
  let branches = 0;
  for (const c of kids.values()) if (c > 1) branches++;
  return `${g.segments.length}s-${branches}b-${maxDepth}d`;
}

function describeForm(key: string): string {
  const [s, b, d] = key.split('-').map((x) => parseInt(x, 10));
  return `${s} segments, ${b} branch point${b === 1 ? '' : 's'}, depth ${d}`;
}

function fmtVal(v: unknown): string {
  if (typeof v === 'number') return (Math.round(v * 1000) / 1000).toString();
  return String(v);
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

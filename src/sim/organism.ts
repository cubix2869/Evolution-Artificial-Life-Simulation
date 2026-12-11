import { Body, segmentDepths } from './body';
import { Brain } from './brain';
import { Genome, jointInLabel, jointOutLabel } from './genome';
import { clamp, TAU } from './math';
import { CELL, KMAX, World } from './world';

/**
 * METABOLIC MODEL (simplified, see docs/STATUS.md)
 * dE/dt = intake - basal - movement - neural - sensory - stress - upkeep
 * basal = B0 * metabolism * mass^0.75  (allometric abstraction)
 */
export const ENERGY = {
  storagePerMass: 70,
  basal: 0.1,
  /** Energy per unit of mechanical work. */
  movePerWork: 0.00012,
  /** Energy per unit of |torque| per second (activation cost). */
  activation: 0.00012,
  neuralPerConn: 0.0003,
  sensorCost: 0.2,
  chemCost: 0.12,
  defenseCost: 0.3,
  toxResistCost: 0.2,
  stressCoef: 4,
  plantRate: 10,
  meatRate: 9,
  feedCost: 0.12,
  signalCost: 0.15,
  /** Embodied energy per mass unit (paid at birth, partly returned as meat). */
  buildPerMass: 6,
  reproCooldown: 8,
  biteRate: 56,
};

export type DeathCause = 'starvation' | 'stress' | 'toxicity' | 'predation' | 'age';

export const CAUSE_LABEL: Record<DeathCause, string> = {
  starvation: 'Starvation',
  stress: 'Environmental stress',
  toxicity: 'Toxic damage',
  predation: 'Predation',
  age: 'Age-related mortality',
};

/** Brain inputs written by sense(), in the order of the numeric slots used there. */
const SENSE_LABELS = ['energy', 'health', 'age', 'speed', 'spin', 'oscA', 'oscB', 'foodR', 'foodC', 'foodL', 'orgR', 'orgC', 'orgL', 'kin', 'size', 'chemL', 'chemR', 'scent', 'temp', 'terrain', 'toxin', 'touchH', 'touchB', 'light'];

export interface Neighbor {
  org: Organism;
  dist: number;
}

export interface SenseContext {
  world: World;
  neighbors(x: number, y: number, r: number, self: Organism): Neighbor[];
}

export class Organism {
  readonly id: number;
  genome: Genome;
  body: Body;
  brain: Brain;
  /** Brain input index for each SENSE_LABELS entry (-1: input not present). */
  senseIdx: Int16Array;
  energy: number;
  Emax: number;
  health = 1;
  age = 0;
  alive = true;
  cause: DeathCause | null = null;
  speciesId = 0;
  birthTime: number;
  deathTime = -1;
  lastRepro = -999;
  phase = 0;
  /** Neural outputs mapped to actuators (cached). */
  effort = 0.5;
  feed = 0;
  repro = 0;
  signal = 0;
  manual = false;
  /** Lab mode bookkeeping */
  startX = 0;
  startY = 0;
  // statistics
  distance = 0;
  energyUsed = 0;
  foodEaten = 0;
  meatEaten = 0;
  offspring = 0;
  stress = 0;
  lastAttacked = -999;
  attackedBy = 0;
  /** Rolling drain accumulators for attributing cause of death. */
  drainStress = 0;
  drainOther = 0;
  speed = 0;
  /** Cached body extent for the current step (set by the engine). */
  ext = 0;
  /** Cached body-form signature (innovation tracker). */
  formKey = '';
  /** Developmental scale: 1 = adult. Below 1 only when developmental growth is enabled. */
  growth = 1;
  /** Bounding circle around the segment centroid (contact broad phase; rebuilt every step). */
  bcx = 0; bcy = 0; bcr = 0;
  /** Movement energy accumulated since the last biology update. */
  moveAcc = 0;
  private prevX: number;
  private prevY: number;
  private jointIn: number[] = [];
  private jointOut: number[] = [];
  /**
   * Rhythmic motor control (optional rule): each joint follows an oscillation
   * at the genome's oscillator frequency, with a phase lag down the body (a
   * travelling wave) and mirrored strokes on opposite sides; the brain's joint
   * output sets the stroke amplitude instead of the joint angle.
   */
  cpg = false;
  private cpgLag: number[] = [];
  private cpgSide: number[] = [];
  mass: number;
  mass75: number;
  basalRate: number;
  upkeepRate: number;
  lastIntake = 0;
  /** Breakdown of the last second of energy expenditure (for inspector). */
  budget = { basal: 0, move: 0, neural: 0, sensor: 0, stress: 0, intake: 0 };

  constructor(id: number, genome: Genome, x: number, y: number, angle: number, energy: number, time: number, scale = 1) {
    this.id = id;
    this.genome = genome;
    this.body = new Body(genome, x, y, angle, scale);
    this.growth = scale;
    this.brain = new Brain(genome.brain);
    this.senseIdx = Int16Array.from(SENSE_LABELS, (l) => this.brain.inIndex.get(l) ?? -1);
    this.mass = this.body.totalMass;
    this.mass75 = Math.pow(this.mass, 0.75);
    this.Emax = genome.bio.storage * ENERGY.storagePerMass * this.mass;
    this.energy = Math.min(energy, this.Emax);
    this.birthTime = time;
    this.prevX = x;
    this.prevY = y;
    this.startX = x;
    this.startY = y;
    this.basalRate = 0; this.upkeepRate = 0;
    this.updateRates();
    for (let i = 1; i < genome.segments.length; i++) {
      this.jointIn.push(this.brain.inIndex.get(jointInLabel(genome.segments[i].id)) ?? -1);
      this.jointOut.push(this.brain.outIndex.get(jointOutLabel(genome.segments[i].id)) ?? -1);
    }
    const depth = segmentDepths(genome);
    for (let i = 1; i < genome.segments.length; i++) {
      this.cpgLag.push(depth[i] * 0.9);
      this.cpgSide.push(Math.sign(Math.sin(genome.segments[i].restAngle)) || 1);
    }
    this.phase = (id * 0.618) % 1 * TAU;
  }

  get x() { return this.body.x[0]; }
  get y() { return this.body.y[0]; }
  get heading() { return this.body.a[0]; }

  mouth(): { x: number; y: number } {
    const b = this.body;
    const r = b.len[0] * 0.5 + b.rad[0];
    return { x: b.x[0] + Math.cos(b.a[0]) * r, y: b.y[0] + Math.sin(b.a[0]) * r };
  }

  /** Gather sensory inputs into the brain's input vector. */
  sense(ctx: SenseContext, dt: number): void {
    const { world } = ctx;
    const g = this.genome.bio;
    const br = this.brain;
    const inp = br.input;
    const b = this.body;
    const si = this.senseIdx;
    const set = (k: number, v: number) => { const i = si[k]; if (i >= 0) inp[i] = v; };
    const hx = b.x[0], hy = b.y[0], ha = b.a[0];
    const c = Math.cos(ha), s = Math.sin(ha);
    this.phase += TAU * g.oscFreq * dt;
    if (this.phase > TAU * 1000) this.phase -= TAU * 1000;

    set(0 /* energy */, (this.energy / this.Emax) * 2 - 1);
    set(1 /* health */, this.health * 2 - 1);
    set(2 /* age */, clamp(this.age / g.lifespan, 0, 1.5) - 0.5);
    const vt = b.vx[0] * c + b.vy[0] * s;
    set(3 /* speed */, Math.tanh(vt / 12));
    set(4 /* spin */, Math.tanh(b.w[0] / 3));
    set(5 /* oscA */, Math.sin(this.phase));
    set(6 /* oscB */, Math.cos(this.phase));

    const light = world.daylight();
    const range = g.sensorRange * (0.55 + 0.45 * light);
    const fov = g.fov;
    // --- vision: food rays (3 sectors), marching until rock occlusion
    const diet = g.diet;
    const plantW = 1 - diet * 0.8;
    const meatW = 0.2 + diet * 0.8;
    const food = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const ang = ha + (k - 1) * (fov / 3);
      const dx = Math.cos(ang), dy = Math.sin(ang);
      let best = 0;
      for (let d = CELL; d <= range; d += CELL) {
        const px = hx + dx * d, py = hy + dy * d;
        if (px < 0 || py < 0 || px >= world.W || py >= world.H) break;
        const i = world.idx(px, py);
        if (world.rock[i]) break;
        const v = ((world.R[i] * plantW + world.M[i] * meatW) / KMAX) * (1 - 0.6 * (d / range));
        if (v > best) best = v;
      }
      food[k] = clamp(best * 1.6, 0, 1) * 2 - 1;
    }
    // sector order: k=0 is to the right? angle ha - fov/3 is clockwise in screen coords (y down) => right
    set(7 /* foodR */, food[0]); set(8 /* foodC */, food[1]); set(9 /* foodL */, food[2]);

    // --- vision: organisms
    const org = [0, 0, 0];
    let nearest: Organism | null = null;
    let nearestD = Infinity;
    const nbs = ctx.neighbors(hx, hy, range, this);
    for (const nb of nbs) {
      const o = nb.org;
      const rel = Math.atan2(o.y - hy, o.x - hx) - ha;
      const ra = Math.atan2(Math.sin(rel), Math.cos(rel));
      if (Math.abs(ra) > fov / 2) continue;
      const sector = ra < -fov / 6 ? 0 : ra > fov / 6 ? 2 : 1;
      const v = 1 - nb.dist / range;
      if (v > org[sector]) org[sector] = v;
      if (nb.dist < nearestD) { nearestD = nb.dist; nearest = o; }
    }
    let kin = 0, size = 0;
    if (nearest && world.blocked(hx, hy, nearest.x, nearest.y)) {
      // occluded: drop the nearest detection (approximation: sectors keep other detections)
      const sector = (() => { const rel = Math.atan2(nearest.y - hy, nearest.x - hx) - ha; const ra = Math.atan2(Math.sin(rel), Math.cos(rel)); return ra < -fov / 6 ? 0 : ra > fov / 6 ? 2 : 1; })();
      org[sector] = 0;
      nearest = null;
    }
    if (nearest) {
      if (nearest.speciesId === this.speciesId) kin = 1;
      else {
        const dh = Math.abs(((nearest.genome.look.hue - this.genome.look.hue + 540) % 360) - 180);
        kin = 1 - 2 * Math.min(1, dh / 90);
      }
      size = Math.tanh(Math.log(nearest.mass / this.mass));
    }
    set(10 /* orgR */, org[0] * 2 - 1); set(11 /* orgC */, org[1] * 2 - 1); set(12 /* orgL */, org[2] * 2 - 1);
    set(13 /* kin */, kin); set(14 /* size */, size);

    // --- chemical sensing: antennae left/right of the head
    const off = b.rad[0] + 5;
    const fx = hx + c * (b.len[0] * 0.5 + 3), fy = hy + s * (b.len[0] * 0.5 + 3);
    const lx = fx + s * off, ly = fy - c * off; // left in screen coords (y down)
    const rx = fx - s * off, ry = fy + c * off;
    const oR = world.odourR, oM = world.odourM;
    const conc = oR && oM
      ? (x: number, y: number) => (world.sample(oR, x, y) * plantW + world.sample(oM, x, y) * meatW) / KMAX
      : (x: number, y: number) => (world.sample(world.R, x, y) * plantW + world.sample(world.M, x, y) * meatW) / KMAX;
    const c0 = conc(hx, hy);
    const gain = 6 * g.chemSense;
    set(15 /* chemL */, Math.tanh((conc(lx, ly) - c0) * gain * 4 + c0 * gain * 0.2));
    set(16 /* chemR */, Math.tanh((conc(rx, ry) - c0) * gain * 4 + c0 * gain * 0.2));
    set(17 /* scent */, Math.tanh(world.sample(world.scent, hx, hy) * 2 * g.chemSense));

    const ci = world.idx(hx, hy);
    const temp = world.temperatureAt(ci);
    set(18 /* temp */, clamp((temp - g.tempOpt) / (g.tempTol * 2), -1, 1));
    set(19 /* terrain */, clamp(world.resistanceAt(hx, hy) - 1, -1, 1));
    set(20 /* toxin */, world.tox[ci] * 2 - 1);
    set(21 /* touchH */, Math.tanh(b.touch[0] * 0.5));
    let tb = 0;
    for (let i = 1; i < b.n; i++) tb += b.touch[i];
    set(22 /* touchB */, Math.tanh(tb * 0.3));
    set(23 /* light */, light * 2 - 1);

    for (let j = 0; j < this.jointIn.length; j++) {
      const ii = this.jointIn[j];
      if (ii >= 0) inp[ii] = b.jointAngle(j + 1) / b.range[j + 1];
    }
  }

  /** Run the controller and map outputs onto actuators. */
  think(): void {
    const br = this.brain;
    br.step();
    const b = this.body;
    if (!this.cpg) {
      for (let j = 0; j < this.jointOut.length; j++) {
        const oi = this.jointOut[j];
        if (oi >= 0) b.target[j + 1] = br.output[oi] * b.range[j + 1];
      }
    }
    this.effort = 0.5 + 0.5 * br.out('effort');
    this.feed = br.out('feed');
    this.repro = br.out('repro');
    this.signal = br.out('signal');
  }

  /** Physics step; returns mechanical energy spent. */
  physics(dt: number, world: World, time = 0): number {
    const b = this.body;
    if (this.cpg) {
      // phase from the clock, so it is smooth between brain updates and needs no saved state
      const ph = TAU * this.genome.bio.oscFreq * (time - this.birthTime) + ((this.id * 0.618) % 1) * TAU;
      const out = this.brain.output;
      for (let j = 0; j < this.jointOut.length; j++) {
        const oi = this.jointOut[j];
        if (oi < 0) continue;
        const amp = 0.5 + 0.5 * out[oi];
        b.target[j + 1] = amp * Math.sin(ph - this.cpgLag[j]) * this.cpgSide[j] * b.range[j + 1];
      }
    }
    b.resistance = world.resistanceAt(b.x[0], b.y[0]);
    b.step(dt, this.effort);
    const move = b.lastWork * ENERGY.movePerWork + b.lastEffort * ENERGY.activation * dt;
    return move;
  }

  /** Update odometry (call after physics). */
  odometry(dt: number): void {
    const dx = this.body.x[0] - this.prevX, dy = this.body.y[0] - this.prevY;
    const d = Math.hypot(dx, dy);
    if (d < 50) this.distance += d;
    this.speed = this.speed * 0.95 + (d / dt) * 0.05;
    this.prevX = this.body.x[0];
    this.prevY = this.body.y[0];
  }

  resetOdometry() {
    this.prevX = this.body.x[0];
    this.prevY = this.body.y[0];
  }

  /** Recompute mass-dependent rates (after birth or growth). */
  private updateRates() {
    const b = this.genome.bio;
    this.basalRate = ENERGY.basal * b.metabolism * this.mass75 * (1 + (b.tempTol - 0.1) * 0.6);
    this.upkeepRate =
      ENERGY.neuralPerConn * this.brain.activeConnections +
      ENERGY.sensorCost * (b.sensorRange / 100) * (b.fov / 2) +
      ENERGY.chemCost * b.chemSense +
      (ENERGY.defenseCost * b.defense + ENERGY.toxResistCost * b.toxResist) * this.mass75;
  }

  /** Developmental growth: rescale the body and every mass-dependent quantity. */
  setGrowth(f: number) {
    this.body.regrow(this.genome, f);
    this.growth = f;
    this.mass = this.body.totalMass;
    this.mass75 = Math.pow(this.mass, 0.75);
    this.Emax = this.genome.bio.storage * ENERGY.storagePerMass * this.mass;
    this.energy = Math.min(this.energy, this.Emax);
    this.updateRates();
  }

  /** Physical size (approximate length). */
  length(): number {
    let maxD = 0;
    const b = this.body;
    for (let i = 0; i < b.n; i++) for (let j = i + 1; j < b.n; j++) {
      maxD = Math.max(maxD, Math.hypot(b.x[i] - b.x[j], b.y[i] - b.y[j]) + (b.len[i] + b.len[j]) / 2);
    }
    return Math.max(maxD, b.len[0] + 2 * b.rad[0]);
  }
}

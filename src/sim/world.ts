import { Noise2D } from './noise';
import { Rng } from './rng';
import { clamp, smoothstep, TAU } from './math';

/**
 * ENVIRONMENT
 * -----------
 * The world is a set of coarse spatial fields (cell grid) that drive real
 * mechanics: temperature -> metabolic stress, moisture/fertility -> plant
 * carrying capacity, resistance -> locomotion drag, toxicity -> damage,
 * rock -> collision and line-of-sight occlusion, water -> resistance and
 * temperature buffering. Plant biomass grows logistically per cell
 * (dR/dt = r R (1 - R/K) + seeding), meat from carcasses decays into soil.
 */

export type TerrainStyle = 'natural' | 'divide' | 'archipelago' | 'flat' | 'arena';

export interface WorldSettings {
  width: number;
  height: number;
  style: TerrainStyle;
  /** Plant carrying-capacity multiplier. */
  abundance: number;
  /** Logistic regeneration rate r (per second). */
  regen: number;
  /** Patchiness exponent (higher = more clustered, scarcer between patches). */
  patchiness: number;
  /** Base temperature (-1 cold .. 1 hot). */
  tempBase: number;
  seasonAmplitude: number;
  dayLength: number;
  seasonLength: number;
  waterLevel: number;
  rockDensity: number;
  toxicity: number;
  dayNight: boolean;
  seasons: boolean;
  /** Slow climate change over tens of minutes, 0 (off) .. 1 (strong). */
  climateDrift?: number;
}

export const CELL = 16;
/** Max plant biomass per cell at K multiplier 1 (energy units). */
export const KMAX = 200;
export const ROCK_RADIUS = CELL * 0.72;

export type EventType = 'drought' | 'heatwave' | 'coldsnap' | 'bloom' | 'toxic' | 'flood' | 'obstacle' | 'fragmentation' | 'depletion';

export interface ActiveEvent {
  id: number;
  type: EventType;
  start: number;
  duration: number;
  x: number;
  y: number;
  radius: number;
}

export const EVENT_INFO: Record<EventType, { label: string; duration: number; local: boolean; description: string }> = {
  drought: { label: 'Drought', duration: 240, local: false, description: 'Moisture falls and water recedes; plant capacity drops.' },
  heatwave: { label: 'Heatwave', duration: 180, local: false, description: 'Global temperature rises by a large offset.' },
  coldsnap: { label: 'Cold snap', duration: 180, local: false, description: 'Global temperature falls by a large offset.' },
  bloom: { label: 'Resource bloom', duration: 0, local: true, description: 'Plant biomass in a region jumps to 150% of capacity.' },
  toxic: { label: 'Toxic region', duration: 0, local: true, description: 'Toxicity is released in a region and decays slowly.' },
  flood: { label: 'Flood', duration: 200, local: false, description: 'Water level rises, submerging low terrain.' },
  obstacle: { label: 'New obstacle', duration: 0, local: true, description: 'A rock ridge forms across the region.' },
  fragmentation: { label: 'Habitat fragmentation', duration: 0, local: false, description: 'Rock walls split the world into isolated regions with narrow gaps.' },
  depletion: { label: 'Resource depletion', duration: 0, local: false, description: 'Plant biomass everywhere falls to 15%.' },
};

export class World {
  readonly W: number;
  readonly H: number;
  readonly GW: number;
  readonly GH: number;
  settings: WorldSettings;
  elev: Float32Array;
  moist: Float32Array;
  baseTemp: Float32Array;
  tempOff: Float32Array;
  fert: Float32Array;
  resist: Float32Array;
  tox: Float32Array;
  rock: Uint8Array;
  R: Float32Array;
  K: Float32Array;
  M: Float32Array;
  scent: Float32Array;
  /** Optional rule: plant and carrion odour, a wide blur of R and M that smell reads instead of the local values (null when off). */
  odourR: Float32Array | null = null;
  odourM: Float32Array | null = null;
  private odourTmp: Float32Array | null = null;
  private scentTmp: Float32Array;

  time = 0;
  waterLevel: number;
  moistMul = 1;
  globalTempOff = 0;
  /** Phase of the slow climate cycles (from the world seed). */
  climatePhase = 0;
  events: ActiveEvent[] = [];
  private nextEventId = 1;
  /** Incremented when rocks change (renderer rebuilds). */
  terrainVersion = 0;
  /** Accounting */
  plantGrowth = 0;
  meatToSoil = 0;

  constructor(settings: WorldSettings, rng: Rng | null) {
    this.settings = { ...settings };
    this.W = settings.width;
    this.H = settings.height;
    this.GW = Math.ceil(this.W / CELL);
    this.GH = Math.ceil(this.H / CELL);
    const n = this.GW * this.GH;
    this.elev = new Float32Array(n);
    this.moist = new Float32Array(n);
    this.baseTemp = new Float32Array(n);
    this.tempOff = new Float32Array(n);
    this.fert = new Float32Array(n);
    this.resist = new Float32Array(n);
    this.tox = new Float32Array(n);
    this.rock = new Uint8Array(n);
    this.R = new Float32Array(n);
    this.K = new Float32Array(n);
    this.M = new Float32Array(n);
    this.scent = new Float32Array(n);
    this.scentTmp = new Float32Array(n);
    this.waterLevel = settings.waterLevel;
    if (rng) { this.generate(rng); this.climatePhase = rng.next() * TAU; }
  }

  // ------------------------------------------------------------------ fields

  idx(x: number, y: number): number {
    const cx = clamp(Math.floor(x / CELL), 0, this.GW - 1);
    const cy = clamp(Math.floor(y / CELL), 0, this.GH - 1);
    return cy * this.GW + cx;
  }

  /** Bilinear sample of a field at world coords. */
  sample(f: Float32Array, x: number, y: number): number {
    const gx = clamp(x / CELL - 0.5, 0, this.GW - 1.001);
    const gy = clamp(y / CELL - 0.5, 0, this.GH - 1.001);
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const tx = gx - x0, ty = gy - y0;
    const i = y0 * this.GW + x0;
    const a = f[i], b = f[i + 1], c = f[i + this.GW], d = f[i + this.GW + 1];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  }

  waterDepth(i: number): number {
    return Math.max(0, this.waterLevel - this.elev[i]);
  }

  isWater(i: number): boolean {
    return this.elev[i] < this.waterLevel;
  }

  daylight(): number {
    if (!this.settings.dayNight) return 1;
    const ph = (this.time / this.settings.dayLength) * Math.PI * 2;
    return smoothstep(-0.35, 0.35, Math.sin(ph));
  }

  /** -1..1 seasonal phase (1 = summer). */
  season(): number {
    if (!this.settings.seasons) return 0;
    return Math.sin((this.time / this.settings.seasonLength) * Math.PI * 2);
  }

  seasonName(): string {
    if (!this.settings.seasons) return '—';
    const ph = ((this.time / this.settings.seasonLength) % 1 + 1) % 1;
    return ['Spring', 'Summer', 'Autumn', 'Winter'][Math.floor(ph * 4) % 4];
  }

  temperatureAt(i: number): number {
    const s = this.settings;
    let t = this.baseTemp[i] + this.tempOff[i] + this.globalTempOff;
    t += this.season() * s.seasonAmplitude;
    if (s.dayNight) t += (this.daylight() - 0.5) * 0.25;
    if (this.isWater(i)) t = t * 0.7;
    return t;
  }

  temperature(x: number, y: number): number {
    return this.temperatureAt(this.idx(x, y));
  }

  /** Terrain resistance multiplier for locomotion. */
  resistanceAt(x: number, y: number): number {
    const i = this.idx(x, y);
    if (this.isWater(i)) return 0.7;
    // dense vegetation adds drag
    const veg = this.R[i] / KMAX;
    return this.resist[i] * (1 + 0.25 * veg);
  }

  // ------------------------------------------------------------ generation

  generate(rng: Rng): void {
    const s = this.settings;
    const nE = new Noise2D(rng.fork('elev'));
    const nM = new Noise2D(rng.fork('moist'));
    const nF = new Noise2D(rng.fork('fert'));
    const nR = new Noise2D(rng.fork('rock'));
    const nT = new Noise2D(rng.fork('tox'));
    const nD = new Noise2D(rng.fork('dense'));
    const { GW, GH } = this;
    const sc = 1 / 520;
    const islands: { x: number; y: number; r: number }[] = [];
    if (s.style === 'archipelago') {
      const n = 5 + Math.floor(rng.next() * 3);
      for (let k = 0; k < n; k++) {
        islands.push({ x: rng.range(0.12, 0.88) * this.W, y: rng.range(0.15, 0.85) * this.H, r: rng.range(110, 190) });
      }
    }
    for (let gy = 0; gy < GH; gy++) {
      for (let gx = 0; gx < GW; gx++) {
        const i = gy * GW + gx;
        const x = (gx + 0.5) * CELL, y = (gy + 0.5) * CELL;
        const flat = s.style === 'flat' || s.style === 'arena';
        let e = flat ? 0.1 : nE.fbm(x * sc, y * sc, 5);
        // soft boundary: edges rise slightly
        const bx = Math.min(x, this.W - x) / this.W, by = Math.min(y, this.H - y) / this.H;
        const edge = Math.min(bx, by);
        if (!flat) e += (1 - smoothstep(0, 0.08, edge)) * 0.35;
        let m = flat ? 0.6 : 0.5 + 0.5 * nM.fbm(x * sc * 1.3, y * sc * 1.3, 4);
        let f = flat ? 0.75 : 0.5 + 0.5 * nF.fbm(x * sc * 2.2, y * sc * 2.2, 4);
        f = Math.pow(clamp(f, 0, 1), s.patchiness);
        let t = s.tempBase + (flat ? 0 : (y / this.H - 0.5) * 1.0 + nE.fbm(x * sc * 0.7 + 50, y * sc * 0.7, 3) * 0.2 - Math.max(0, e) * 0.3);
        let res = flat ? 1 : 0.85 + 0.9 * Math.max(0, nD.fbm(x * sc * 2.5, y * sc * 2.5, 3));
        let tox = 0;
        if (!flat && s.toxicity > 0) {
          const tv = nT.fbm(x * sc * 1.8, y * sc * 1.8, 3);
          tox = clamp((tv - 0.45) * 3, 0, 1) * s.toxicity;
        }
        let rock = 0;
        if (!flat && s.rockDensity > 0) {
          const rv = Math.abs(nR.fbm(x * sc * 3, y * sc * 3, 3));
          const ridge = 1 - rv * 2.6;
          if (ridge > 1 - 0.045 * s.rockDensity && e > s.waterLevel + 0.08 && nR.noise(x * 0.004, y * 0.004) > -0.1) rock = 1;
          if (nR.noise(x * 0.05, y * 0.05) > 0.95 - 0.02 * s.rockDensity && rng.next() < 0.25) rock = 1;
        }
        if (s.style === 'archipelago') {
          let best = 0;
          for (const isl of islands) {
            const d = Math.hypot(x - isl.x, y - isl.y) / isl.r;
            best = Math.max(best, 1 - smoothstep(0.7, 1.25, d));
          }
          f = f * 0.15 + best * 0.95;
          res = res * (0.8 + (1 - best) * 1.6);
          m = m * (0.4 + 0.6 * best);
          e = e * 0.5 + (best - 0.5) * 0.25;
        }
        if (s.style === 'divide') {
          // two climatic halves
          t = s.tempBase + (x < this.W / 2 ? -0.35 : 0.35) + nE.fbm(x * sc, y * sc, 3) * 0.15;
        }
        this.elev[i] = e;
        this.moist[i] = clamp(m, 0, 1);
        this.fert[i] = clamp(f, 0, 1);
        this.baseTemp[i] = clamp(t, -1.5, 1.5);
        this.resist[i] = res;
        this.tox[i] = tox;
        this.rock[i] = rock;
      }
    }
    if (s.style === 'divide') {
      // central wall with two narrow passages
      const cx = Math.floor(GW / 2);
      const gaps = [Math.floor(GH * 0.3), Math.floor(GH * 0.72)];
      for (let gy = 0; gy < GH; gy++) {
        if (gaps.some((g) => Math.abs(gy - g) <= 2)) continue;
        for (let dx = -1; dx <= 0; dx++) this.rock[gy * GW + cx + dx] = 1;
      }
    }
    // moisture boost near water; water cells get no rocks
    for (let i = 0; i < this.elev.length; i++) {
      if (this.isWater(i)) { this.rock[i] = 0; this.moist[i] = 1; }
    }
    this.computeK();
    for (let i = 0; i < this.R.length; i++) this.R[i] = this.K[i] * rng.range(0.4, 0.9);
    this.terrainVersion++;
  }

  computeK(): void {
    const s = this.settings;
    const season = this.season();
    const seasonGrowth = s.seasons ? 0.75 + 0.25 * season : 1;
    for (let i = 0; i < this.K.length; i++) {
      if (this.rock[i]) { this.K[i] = 0; continue; }
      const temp = this.temperatureAt(i);
      const tempF = clamp(1 - Math.abs(temp - 0.1) * 0.55, 0.15, 1);
      const m = this.moist[i] * this.moistMul;
      const moistF = clamp(0.2 + m * 1.1, 0, 1);
      let k = KMAX * s.abundance * this.fert[i] * moistF * tempF * seasonGrowth * (1 - this.tox[i] * 0.8);
      const depth = this.waterDepth(i);
      if (depth > 0) k *= depth > 0.08 ? 0.15 : 0.5;
      this.K[i] = Math.max(0, k);
    }
  }

  // ------------------------------------------------------------- dynamics

  /** Environment update (called at ~5 Hz with the elapsed dt). */
  update(dt: number): void {
    this.updateEvents();
    this.computeK();
    const s = this.settings;
    const light = this.daylight();
    const r = s.regen * (0.35 + 0.65 * light);
    const { R, K, M, GW, GH } = this;
    let growth = 0;
    for (let i = 0; i < R.length; i++) {
      const k = K[i];
      let v = R[i];
      if (k <= 0.01) {
        // plants die off where capacity vanished (e.g. drought)
        v -= v * 0.08 * dt;
      } else if (v > k) {
        v -= (v - k) * 0.05 * dt; // overshoot decays
      } else {
        // logistic growth + small seeding term so depleted cells recover
        const dv = r * v * (1 - v / k) * dt + 0.0025 * k * dt * s.regen * 10;
        v += dv;
        growth += dv;
      }
      R[i] = v < 0 ? 0 : v;
      // meat decomposes into soil (boosting plants nearby)
      const m = M[i];
      if (m > 0) {
        const dm = Math.min(m, m * 0.025 * dt + 0.02 * dt);
        M[i] = m - dm;
        R[i] = Math.min(R[i] + dm * 0.5, Math.max(k * 1.4, R[i]));
        this.meatToSoil += dm;
      }
      // toxicity and temperature offsets relax slowly
      if (this.tox[i] > 0) this.tox[i] = Math.max(0, this.tox[i] - 0.0008 * dt);
      const to = this.tempOff[i];
      if (to !== 0) this.tempOff[i] = Math.abs(to) < 0.002 ? 0 : to * (1 - 0.004 * dt);
    }
    this.plantGrowth += growth;
    // scent: diffuse + decay
    const S = this.scent, T = this.scentTmp;
    const diff = Math.min(0.2, 0.6 * dt);
    const decay = Math.exp(-0.35 * dt);
    for (let y = 0; y < GH; y++) {
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        const c = S[i];
        const l = x > 0 ? S[i - 1] : c, rr = x < GW - 1 ? S[i + 1] : c;
        const u = y > 0 ? S[i - GW] : c, d = y < GH - 1 ? S[i + GW] : c;
        T[i] = (c + diff * (l + rr + u + d - 4 * c)) * decay;
      }
    }
    S.set(T);
  }

  private updateEvents(): void {
    let moistMul = 1, tempOff = 0, water = this.settings.waterLevel;
    // slow climate drift: two incommensurate temperature cycles (40 and 97 minutes)
    // and recurring dry eras (55 minutes); deterministic in time, so saves need no extra state
    const drift = this.settings.climateDrift ?? 0;
    if (drift > 0) {
      const t = this.time, ph = this.climatePhase;
      tempOff += drift * 0.4 * (0.6 * Math.sin((TAU * t) / 2400 + ph) + 0.4 * Math.sin((TAU * t) / 5820 + 2.3 * ph));
      moistMul *= 1 - drift * 0.45 * Math.max(0, Math.sin((TAU * t) / 3300 + 1.7 * ph));
    }
    const keep: ActiveEvent[] = [];
    for (const e of this.events) {
      const age = this.time - e.start;
      if (e.duration > 0 && age > e.duration) continue;
      keep.push(e);
      // ramp in and out over 20% of duration
      const ramp = e.duration > 0 ? Math.min(1, age / (e.duration * 0.2), (e.duration - age) / (e.duration * 0.2)) : 1;
      switch (e.type) {
        case 'drought': moistMul *= 1 - 0.65 * ramp; water -= 0.18 * ramp; break;
        case 'heatwave': tempOff += 0.55 * ramp; break;
        case 'coldsnap': tempOff -= 0.55 * ramp; break;
        case 'flood': water += 0.16 * ramp; break;
      }
    }
    this.events = keep;
    this.moistMul = moistMul;
    this.globalTempOff = tempOff;
    if (Math.abs(water - this.waterLevel) > 1e-4) {
      this.waterLevel = water;
    }
  }

  /** Apply an environmental event. Returns the event record. */
  triggerEvent(type: EventType, x: number, y: number, rng: Rng, radius = 160): ActiveEvent {
    const info = EVENT_INFO[type];
    const ev: ActiveEvent = { id: this.nextEventId++, type, start: this.time, duration: info.duration, x, y, radius };
    switch (type) {
      case 'bloom':
        this.forCells(x, y, radius, (i, f) => { this.R[i] = Math.max(this.R[i], this.K[i] * 1.5 * f + this.R[i] * (1 - f)); });
        break;
      case 'toxic':
        this.forCells(x, y, radius, (i, f) => { this.tox[i] = clamp(this.tox[i] + 0.9 * f, 0, 1); });
        break;
      case 'depletion':
        for (let i = 0; i < this.R.length; i++) this.R[i] *= 0.15;
        break;
      case 'obstacle': {
        const ang = rng.next() * Math.PI;
        const len = radius * 2;
        for (let t = -len / 2; t <= len / 2; t += CELL * 0.5) {
          const px = x + Math.cos(ang) * t, py = y + Math.sin(ang) * t;
          const w = 1 + (rng.next() < 0.3 ? 1 : 0);
          this.forCells(px, py, CELL * w * 0.8, (i) => { if (!this.isWater(i)) this.rock[i] = 1; });
        }
        this.terrainVersion++;
        break;
      }
      case 'fragmentation': {
        const { GW, GH } = this;
        const cx = Math.floor(GW * rng.range(0.4, 0.6));
        const cy = Math.floor(GH * rng.range(0.4, 0.6));
        const gapX = [Math.floor(GH * rng.range(0.15, 0.35)), Math.floor(GH * rng.range(0.65, 0.85))];
        const gapY = [Math.floor(GW * rng.range(0.15, 0.35)), Math.floor(GW * rng.range(0.65, 0.85))];
        for (let gy = 0; gy < GH; gy++) if (!gapX.some((g) => Math.abs(gy - g) <= 1)) { this.rock[gy * GW + cx] = 1; this.rock[gy * GW + cx + 1] = 1; }
        for (let gx = 0; gx < GW; gx++) if (!gapY.some((g) => Math.abs(gx - g) <= 1)) { this.rock[cy * GW + gx] = 1; this.rock[(cy + 1) * GW + gx] = 1; }
        this.terrainVersion++;
        break;
      }
    }
    this.events.push(ev);
    if (ev.duration === 0) this.events.pop(); // instant events are only logged
    return ev;
  }

  /** Iterate cells within radius with linear falloff factor f in (0,1]. */
  forCells(x: number, y: number, radius: number, fn: (i: number, f: number) => void): void {
    const x0 = clamp(Math.floor((x - radius) / CELL), 0, this.GW - 1);
    const x1 = clamp(Math.floor((x + radius) / CELL), 0, this.GW - 1);
    const y0 = clamp(Math.floor((y - radius) / CELL), 0, this.GH - 1);
    const y1 = clamp(Math.floor((y + radius) / CELL), 0, this.GH - 1);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const cx = (gx + 0.5) * CELL, cy = (gy + 0.5) * CELL;
        const d = Math.hypot(cx - x, cy - y);
        if (d > radius) continue;
        fn(gy * this.GW + gx, 1 - d / (radius + 1e-6) * 0.999);
      }
    }
  }

  // ----------------------------------------------------------- brushes

  paintResource(x: number, y: number, radius: number, amount: number, falloff: number): number {
    let added = 0;
    this.forCells(x, y, radius, (i, f) => {
      if (this.rock[i]) return;
      const w = falloff > 0 ? Math.pow(f, falloff) : 1;
      const before = this.R[i];
      this.R[i] = Math.max(0, Math.min(KMAX * 2.5, this.R[i] + amount * w));
      added += this.R[i] - before;
    });
    return added;
  }

  paintRock(x: number, y: number, radius: number, add: boolean): void {
    this.forCells(x, y, radius, (i) => { this.rock[i] = add && !this.isWater(i) ? 1 : 0; if (add) this.R[i] = 0; });
    this.terrainVersion++;
  }

  paintResistance(x: number, y: number, radius: number, delta: number): void {
    this.forCells(x, y, radius, (i, f) => { this.resist[i] = clamp(this.resist[i] + delta * f, 0.5, 3); });
  }

  paintTemperature(x: number, y: number, radius: number, delta: number): void {
    this.forCells(x, y, radius, (i, f) => { this.tempOff[i] = clamp(this.tempOff[i] + delta * f, -1.5, 1.5); });
  }

  addMeat(x: number, y: number, amount: number, radius: number): void {
    if (amount <= 0) return;
    let wsum = 0;
    const cells: [number, number][] = [];
    this.forCells(x, y, Math.max(radius, CELL), (i, f) => { cells.push([i, f]); wsum += f; });
    if (!cells.length) { this.M[this.idx(x, y)] += amount; return; }
    for (const [i, f] of cells) this.M[i] += (amount * f) / wsum;
  }

  /** Line of sight blocked by rock? (DDA sampling at half-cell steps). */
  blocked(x0: number, y0: number, x1: number, y1: number): boolean {
    const dx = x1 - x0, dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    const steps = Math.ceil(dist / (CELL * 0.6));
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      if (this.rock[this.idx(x0 + dx * t, y0 + dy * t)]) return true;
    }
    return false;
  }

  totalCapacity(): number {
    let s = 0;
    for (let i = 0; i < this.K.length; i++) s += this.K[i];
    return s;
  }

  totalPlant(): number {
    let s = 0;
    for (let i = 0; i < this.R.length; i++) s += this.R[i];
    return s;
  }

  totalMeat(): number {
    let s = 0;
    for (let i = 0; i < this.M.length; i++) s += this.M[i];
    return s;
  }

  meanTemperature(): number {
    let s = 0, n = 0;
    for (let i = 0; i < this.elev.length; i += 7) { s += this.temperatureAt(i); n++; }
    return s / n;
  }

  // ------------------------------------------------------------ persistence

  /**
   * Recompute the odour fields: two passes of a separable box blur (radius 4
   * cells, about 64 units, so roughly 130 units across after both passes),
   * which spreads each patch's smell well beyond the patch itself.
   */
  updateOdour(): void {
    const { GW, GH } = this;
    const n = GW * GH;
    if (!this.odourR || this.odourR.length !== n) { this.odourR = new Float32Array(n); this.odourM = new Float32Array(n); }
    if (!this.odourTmp || this.odourTmp.length !== n) this.odourTmp = new Float32Array(n);
    const tmp = this.odourTmp;
    const blur = (src: Float32Array, dst: Float32Array) => {
      const r = 4;
      let a = src, b = tmp;
      for (let pass = 0; pass < 2; pass++) {
        // horizontal: a -> b
        for (let y = 0; y < GH; y++) {
          const row = y * GW;
          let acc = 0, cnt = 0;
          for (let x = 0; x <= Math.min(r, GW - 1); x++) { acc += a[row + x]; cnt++; }
          for (let x = 0; x < GW; x++) {
            b[row + x] = acc / cnt;
            const add = x + r + 1, rem = x - r;
            if (add < GW) { acc += a[row + add]; cnt++; }
            if (rem >= 0) { acc -= a[row + rem]; cnt--; }
          }
        }
        // vertical: b -> dst
        for (let x = 0; x < GW; x++) {
          let acc = 0, cnt = 0;
          for (let y = 0; y <= Math.min(r, GH - 1); y++) { acc += b[y * GW + x]; cnt++; }
          for (let y = 0; y < GH; y++) {
            dst[y * GW + x] = acc / cnt;
            const add = y + r + 1, rem = y - r;
            if (add < GH) { acc += b[add * GW + x]; cnt++; }
            if (rem >= 0) { acc -= b[rem * GW + x]; cnt--; }
          }
        }
        a = dst;
      }
    };
    blur(this.R, this.odourR!);
    blur(this.M, this.odourM!);
  }

  serialize() {
    // Float32 values convert to JS numbers exactly, so a save restores the field bit for bit.
    const enc = (a: Float32Array | Uint8Array) => Array.from(a);
    return {
      settings: this.settings,
      time: this.time,
      waterLevel: this.waterLevel,
      events: this.events,
      nextEventId: this.nextEventId,
      elev: enc(this.elev), moist: enc(this.moist), baseTemp: enc(this.baseTemp), tempOff: enc(this.tempOff),
      fert: enc(this.fert), resist: enc(this.resist), tox: enc(this.tox), rock: Array.from(this.rock),
      R: enc(this.R), M: enc(this.M), scent: enc(this.scent),
      ...(this.odourR && this.odourM ? { odourR: enc(this.odourR), odourM: enc(this.odourM) } : {}),
      moistMul: this.moistMul, globalTempOff: this.globalTempOff, climatePhase: this.climatePhase,
      plantGrowth: this.plantGrowth, meatToSoil: this.meatToSoil,
    };
  }

  static deserialize(d: ReturnType<World['serialize']>): World {
    const w = new World(d.settings, null);
    const n = w.GW * w.GH;
    const chk = (a: number[], name: string) => { if (!Array.isArray(a) || a.length !== n) throw new Error(`World field ${name} has wrong size`); return a; };
    w.elev.set(chk(d.elev, 'elev')); w.moist.set(chk(d.moist, 'moist')); w.baseTemp.set(chk(d.baseTemp, 'baseTemp'));
    w.tempOff.set(chk(d.tempOff, 'tempOff')); w.fert.set(chk(d.fert, 'fert')); w.resist.set(chk(d.resist, 'resist'));
    w.tox.set(chk(d.tox, 'tox')); w.rock.set(chk(d.rock, 'rock')); w.R.set(chk(d.R, 'R')); w.M.set(chk(d.M, 'M'));
    w.time = d.time; w.waterLevel = d.waterLevel; w.events = d.events ?? []; w.nextEventId = d.nextEventId ?? 1;
    w.plantGrowth = d.plantGrowth ?? 0; w.meatToSoil = d.meatToSoil ?? 0;
    if (Array.isArray(d.scent) && d.scent.length === n) w.scent.set(d.scent);
    const dd = d as { odourR?: number[]; odourM?: number[] };
    if (Array.isArray(dd.odourR) && dd.odourR.length === n && Array.isArray(dd.odourM) && dd.odourM.length === n) { w.odourR = Float32Array.from(dd.odourR); w.odourM = Float32Array.from(dd.odourM); }
    w.moistMul = d.moistMul ?? 1; w.globalTempOff = d.globalTempOff ?? 0; w.climatePhase = d.climatePhase ?? 0;
    w.computeK();
    w.terrainVersion++;
    return w;
  }
}

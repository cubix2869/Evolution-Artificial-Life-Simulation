import { Genome, segmentMass } from './genome';
import { clamp, wrapAngle } from './math';

/**
 * ARTICULATED BODY PHYSICS
 * ------------------------
 * Each organism is a tree of rigid capsule segments connected by revolute
 * joints. Simulation is top-down: there is no gravity. The only way an
 * organism can translate is by pushing against the medium/ground through
 * ANISOTROPIC RESISTANCE: each segment resists sideways (normal) motion more
 * than lengthwise (tangential) motion, a simplified resistive-force model of
 * crawling / swimming at low Reynolds number. Internal joint motors apply
 * equal and opposite torques, and joint constraints apply equal and opposite
 * impulses, so with resistance disabled the centre of mass cannot move.
 *
 * Integration: semi-implicit Euler with implicit (unconditionally stable)
 * drag, sequential-impulse velocity constraints and a non-linear Gauss-Seidel
 * position projection for joint drift.
 */

export const PHYS = {
  dt: 1 / 60,
  /** Lateral resistance per unit of (length + 2r). */
  drag: 0.1,
  /** Angular resistance factor. */
  angDrag: 0.025,
  velIterations: 4,
  posIterations: 2,
  /** Motor torque scale (per unit of child mass x length). */
  torqueScale: 160,
  /** Kp = stiffness * kpScale * maxTorque. */
  kpScale: 2.2,
  /** Kd relative to Kp. */
  kdRatio: 0.03,
  limitStiffness: 3,
  /**
   * Oar feathering: on its return stroke a limb meets this fraction of its
   * normal sideways resistance (it turns edge-on, as oars, fins and cilia do).
   * Without it, a limb rowing back and forth in a viscous medium undoes on the
   * way back what it gained on the way forward, and only undulating chains can
   * swim. Applies in full to segments set at least 30 degrees off their parent's
   * axis, fading to nothing for segments in line with it (worm-like chains).
   */
  feather: 0.35,
  /** Hard cap on any single segment speed (units/s), safety net. */
  maxSpeed: 400,
  maxAngVel: 40,
};

/**
 * DEVELOPMENT
 * -----------
 * With developmental growth on, offspring are born at DEV_BIRTH_SCALE of adult
 * linear size and grow toward 1. The body plan also unfolds: the root and the
 * segments attached directly to it are present from birth, while deeper
 * segments start as small buds and grow out in order of depth (nearest the
 * root first) as the juvenile develops, like limbs and posterior segments
 * that appear after hatching. At scale 1 every segment is fully formed.
 */
export const DEV_BIRTH_SCALE = 0.6;
/** Size of an undeveloped segment relative to its developed size. */
export const BUD_MIN = 0.3;

/** Depth of each segment in the body tree (root = 0). */
export function segmentDepths(g: Genome): number[] {
  const d: number[] = [];
  for (let i = 0; i < g.segments.length; i++) d.push(i === 0 ? 0 : d[g.segments[i].parent] + 1);
  return d;
}

/** Developmental size factor of a segment at `depth` when the body is at scale `f`. */
export function budFactor(depth: number, maxDepth: number, f: number): number {
  if (f >= 1 || depth <= 1) return 1;
  const p = Math.max(0, (f - DEV_BIRTH_SCALE) / (1 - DEV_BIRTH_SCALE)); // 0 at birth, 1 at adult size
  // deeper segments start later: onset spreads over the first 70% of development
  const onset = maxDepth > 1 ? ((depth - 2) / (maxDepth - 1)) * 0.7 : 0;
  return Math.min(1, BUD_MIN + ((1 - BUD_MIN) * Math.max(0, p - onset)) / 0.3);
}

/** Total mass of a genome's body at developmental scale `f` (buds included). */
export function developedMass(g: Genome, f: number): number {
  if (f >= 1) { let m = 0; for (const s of g.segments) m += segmentMass(s); return m; }
  const d = segmentDepths(g);
  const D = Math.max(...d);
  let m = 0;
  for (let i = 0; i < g.segments.length; i++) { const k = f * budFactor(d[i], D, f); m += segmentMass(g.segments[i]) * k * k; }
  return m;
}

export class Body {
  n: number;
  x: Float64Array; y: Float64Array; a: Float64Array;
  vx: Float64Array; vy: Float64Array; w: Float64Array;
  len: Float64Array; rad: Float64Array;
  invM: Float64Array; invI: Float64Array; mass: Float64Array;
  aniso: Float64Array;
  /** Per-step joint solver scratch (anchor arms, effective-mass matrix and its inverse determinant). */
  jrAx!: Float64Array; jrAy!: Float64Array; jrBx!: Float64Array; jrBy!: Float64Array;
  jK11!: Float64Array; jK12!: Float64Array; jK22!: Float64Array; jInv!: Float64Array;
  /** projectJoints trig cache: cos/sin of a[i] while tOk[i] is set. */
  private tC!: Float64Array; private tS!: Float64Array; private tOk!: Uint8Array;
  /** cos/sin of each segment angle at the end of the last step (used by contacts). */
  cs!: Float64Array; sn!: Float64Array;
  parent: Int16Array;
  /** Anchor offset along parent axis (parent-local x). */
  pAnchor: Float64Array;
  rest: Float64Array; range: Float64Array;
  maxT: Float64Array; kp: Float64Array; kd: Float64Array;
  /** Motor target joint angle (set by the brain). */
  target: Float64Array;
  /** Last applied motor torque (for energy + visualisation). */
  torque: Float64Array;
  /** Contact pressure this step. */
  touch: Float64Array;
  /** Feathering: drag reduction on the return stroke (0 = none) and which way the power stroke turns. */
  featherK: Float64Array; featherSide: Float64Array;
  totalMass = 0;
  /** Mechanical work done by motors in the last step (energy units). */
  lastWork = 0;
  /** Sum of |torque| in the last step. */
  lastEffort = 0;
  /** Resistance multiplier sampled from terrain (set by engine). */
  resistance = 1;
  /** Disable all medium resistance (used for tests). */
  noDrag = false;

  constructor(g: Genome, x: number, y: number, angle: number, scale = 1) {
    const segs = g.segments;
    const n = segs.length;
    this.n = n;
    const F = () => new Float64Array(n);
    this.x = F(); this.y = F(); this.a = F(); this.vx = F(); this.vy = F(); this.w = F();
    this.len = F(); this.rad = F(); this.invM = F(); this.invI = F(); this.mass = F(); this.aniso = F();
    this.parent = new Int16Array(n);
    this.pAnchor = F(); this.rest = F(); this.range = F(); this.maxT = F(); this.kp = F(); this.kd = F();
    this.target = F(); this.torque = F(); this.touch = F();
    this.featherK = F(); this.featherSide = F();
    this.jrAx = F(); this.jrAy = F(); this.jrBx = F(); this.jrBy = F();
    this.jK11 = F(); this.jK12 = F(); this.jK22 = F(); this.jInv = F();
    this.tC = F(); this.tS = F(); this.tOk = new Uint8Array(n);
    this.cs = F(); this.sn = F();
    for (let i = 0; i < n; i++) {
      this.aniso[i] = segs[i].aniso;
      this.parent[i] = segs[i].parent;
      this.rest[i] = segs[i].restAngle;
      this.range[i] = segs[i].range;
    }
    this.setFeathering(true);
    this.applyScale(g, scale);
    this.place(x, y, angle);
  }

  /** Turn oar feathering on or off (see PHYS.feather). */
  setFeathering(on: boolean) {
    for (let i = 1; i < this.n; i++) {
      // power stroke sweeps the limb backward: away from the head for a limb
      // set to the left (positive rest angle), the other way for one on the right
      const sr = Math.sin(this.rest[i]);
      this.featherK[i] = on ? (1 - PHYS.feather) * Math.min(1, Math.abs(sr) * 2) : 0;
      this.featherSide[i] = Math.sign(sr);
    }
  }

  /** Current developmental scale (1 = adult size from the genome). */
  scale = 1;
  private depth: number[] = [];
  private maxDepth = 0;

  /** Set segment sizes, masses and motor strengths for a developmental scale. */
  private applyScale(g: Genome, f: number) {
    const segs = g.segments;
    let total = 0;
    this.scale = f;
    if (f < 1 && this.depth.length !== this.n) { this.depth = segmentDepths(g); this.maxDepth = Math.max(...this.depth); }
    const k = (i: number) => (f >= 1 ? 1 : f * budFactor(this.depth[i], this.maxDepth, f));
    for (let i = 0; i < this.n; i++) {
      const s = segs[i];
      const fi = k(i);
      const L = s.length * fi, R = s.radius * fi;
      const m = segmentMass(s) * fi * fi; // mass ~ area
      total += m;
      this.len[i] = L;
      this.rad[i] = R;
      this.mass[i] = m;
      this.invM[i] = 1 / m;
      this.invI[i] = 1 / ((m * (L * L + 4 * R * R)) / 12);
      if (i > 0) {
        const p = segs[s.parent];
        this.pAnchor[i] = (s.attach * p.length * k(s.parent)) / 2;
        const maxT = s.strength * PHYS.torqueScale * m * L;
        this.maxT[i] = maxT;
        this.kp[i] = s.stiffness * PHYS.kpScale * maxT;
        this.kd[i] = this.kp[i] * PHYS.kdRatio;
      }
    }
    this.totalMass = total;
  }

  /** Grow (or shrink) in place: keeps the root and every segment angle, re-lays the chain. */
  regrow(g: Genome, f: number) {
    this.applyScale(g, f);
    for (let i = 1; i < this.n; i++) {
      const p = this.parent[i];
      this.x[i] = this.x[p] + Math.cos(this.a[p]) * this.pAnchor[i] + Math.cos(this.a[i]) * this.len[i] * 0.5;
      this.y[i] = this.y[p] + Math.sin(this.a[p]) * this.pAnchor[i] + Math.sin(this.a[i]) * this.len[i] * 0.5;
    }
    this.updateTrig();
  }

  /** Total mass this body would have at developmental scale `f`. */
  massAt(g: Genome, f: number): number {
    return developedMass(g, f);
  }

  /** Lay out the body in its rest pose with the root at (x, y). */
  place(x: number, y: number, angle: number): void {
    this.x[0] = x; this.y[0] = y; this.a[0] = angle;
    for (let i = 1; i < this.n; i++) {
      const p = this.parent[i];
      const ap = this.a[p];
      const ac = ap + this.rest[i];
      const axp = this.x[p] + Math.cos(ap) * this.pAnchor[i];
      const ayp = this.y[p] + Math.sin(ap) * this.pAnchor[i];
      this.a[i] = ac;
      this.x[i] = axp + Math.cos(ac) * this.len[i] * 0.5;
      this.y[i] = ayp + Math.sin(ac) * this.len[i] * 0.5;
    }
    this.vx.fill(0); this.vy.fill(0); this.w.fill(0);
    this.updateTrig();
  }

  jointAngle(i: number): number {
    return wrapAngle(this.a[i] - this.a[this.parent[i]] - this.rest[i]);
  }

  /** Mass-weighted centre. */
  com(out: { x: number; y: number }): { x: number; y: number } {
    let sx = 0, sy = 0;
    for (let i = 0; i < this.n; i++) { sx += this.x[i] * this.mass[i]; sy += this.y[i] * this.mass[i]; }
    out.x = sx / this.totalMass; out.y = sy / this.totalMass;
    return out;
  }

  linearMomentum(): { px: number; py: number } {
    let px = 0, py = 0;
    for (let i = 0; i < this.n; i++) { px += this.vx[i] * this.mass[i]; py += this.vy[i] * this.mass[i]; }
    return { px, py };
  }

  /** Bounding radius around root (approx). */
  extent(): number {
    let r = 0;
    for (let i = 0; i < this.n; i++) {
      const dx = this.x[i] - this.x[0], dy = this.y[i] - this.y[0];
      r = Math.max(r, Math.hypot(dx, dy) + this.len[i] * 0.5 + this.rad[i]);
    }
    return r;
  }

  /**
   * Advance one fixed timestep. `effort` in [0,1] scales available motor torque.
   * Returns false if the state became invalid (NaN) and was reset.
   */
  step(dt: number, effort: number): boolean {
    const n = this.n;
    const { x, y, a, vx, vy, w, invM, invI } = this;
    let work = 0, effSum = 0;

    // 1. Joint motors (PD control toward target, torque clamped) + soft limits
    for (let i = 1; i < n; i++) {
      const p = this.parent[i];
      const ang = wrapAngle(a[i] - a[p] - this.rest[i]);
      const relW = w[i] - w[p];
      const tgt = clamp(this.target[i], -this.range[i], this.range[i]);
      const maxT = this.maxT[i] * effort;
      let tau = this.kp[i] * (tgt - ang) - this.kd[i] * relW;
      tau = clamp(tau, -maxT, maxT);
      this.torque[i] = tau;
      work += Math.abs(tau * relW) * dt;
      effSum += Math.abs(tau);
      // passive joint limit (not counted as metabolic work)
      const r = this.range[i];
      let lim = 0;
      if (ang > r) lim = -this.maxT[i] * PHYS.limitStiffness * (ang - r) - this.kd[i] * relW;
      else if (ang < -r) lim = -this.maxT[i] * PHYS.limitStiffness * (ang + r) - this.kd[i] * relW;
      const t = tau + lim;
      w[i] += t * invI[i] * dt;
      w[p] -= t * invI[p] * dt;
    }
    this.lastWork = work;
    this.lastEffort = effSum;

    // 2. Anisotropic medium resistance (implicit)
    if (!this.noDrag) {
      const res = this.resistance;
      const cs = this.cs, sn = this.sn; // angles are unchanged since the cache was filled
      for (let i = 0; i < n; i++) {
        const c = cs[i], s = sn[i];
        const vt = vx[i] * c + vy[i] * s;
        const vn = -vx[i] * s + vy[i] * c;
        let cn = PHYS.drag * res * (this.len[i] + 2 * this.rad[i]);
        // return stroke of a feathering limb
        if (this.featherK[i] > 0 && (w[i] - w[this.parent[i]]) * this.featherSide[i] < 0) cn *= 1 - this.featherK[i];
        const ct = cn / this.aniso[i];
        const vt2 = vt / (1 + ct * dt * invM[i]);
        const vn2 = vn / (1 + cn * dt * invM[i]);
        vx[i] = vt2 * c - vn2 * s;
        vy[i] = vt2 * s + vn2 * c;
        const L = this.len[i];
        const cw = PHYS.angDrag * res * (L * L * L / 12 + 2 * this.rad[i] * L);
        w[i] = w[i] / (1 + cw * dt * invI[i]);
      }
    }

    // 3. Joint velocity constraints (sequential impulses). Anchor arms and the
    // effective-mass matrix are constant during the iterations, so compute them once.
    const { jrAx: rAx, jrAy: rAy, jrBx: rBx, jrBy: rBy, jK11, jK12, jK22, jInv } = this;
    for (let i = 1; i < n; i++) {
      const p = this.parent[i];
      rAx[i] = this.cs[p] * this.pAnchor[i];
      rAy[i] = this.sn[p] * this.pAnchor[i];
      rBx[i] = -this.cs[i] * this.len[i] * 0.5;
      rBy[i] = -this.sn[i] * this.len[i] * 0.5;
      const mA = invM[p], mB = invM[i], iA = invI[p], iB = invI[i];
      const rax = rAx[i], ray = rAy[i], rbx = rBx[i], rby = rBy[i];
      const k11 = mA + mB + iA * ray * ray + iB * rby * rby;
      const k12 = -iA * rax * ray - iB * rbx * rby;
      const k22 = mA + mB + iA * rax * rax + iB * rbx * rbx;
      const det = k11 * k22 - k12 * k12;
      jK11[i] = k11; jK12[i] = k12; jK22[i] = k22;
      jInv[i] = Math.abs(det) < 1e-12 ? 0 : 1 / det;
    }
    for (let it = 0; it < PHYS.velIterations; it++) {
      for (let i = 1; i < n; i++) {
        const inv = jInv[i];
        if (inv === 0) continue;
        const p = this.parent[i];
        const mA = invM[p], mB = invM[i], iA = invI[p], iB = invI[i];
        const rax = rAx[i], ray = rAy[i], rbx = rBx[i], rby = rBy[i];
        const cdx = vx[i] - w[i] * rby - (vx[p] - w[p] * ray);
        const cdy = vy[i] + w[i] * rbx - (vy[p] + w[p] * rax);
        const lx = -(jK22[i] * cdx - jK12[i] * cdy) * inv;
        const ly = -(-jK12[i] * cdx + jK11[i] * cdy) * inv;
        vx[p] -= lx * mA; vy[p] -= ly * mA; w[p] -= iA * (rax * ly - ray * lx);
        vx[i] += lx * mB; vy[i] += ly * mB; w[i] += iB * (rbx * ly - rby * lx);
      }
    }

    // 4. Integrate
    for (let i = 0; i < n; i++) {
      const sp = Math.hypot(vx[i], vy[i]);
      if (sp > PHYS.maxSpeed) { vx[i] *= PHYS.maxSpeed / sp; vy[i] *= PHYS.maxSpeed / sp; }
      if (w[i] > PHYS.maxAngVel) w[i] = PHYS.maxAngVel; else if (w[i] < -PHYS.maxAngVel) w[i] = -PHYS.maxAngVel;
      x[i] += vx[i] * dt;
      y[i] += vy[i] * dt;
      a[i] += w[i] * dt;
    }

    // 5. Position projection (removes joint drift without injecting energy)
    this.projectJoints(PHYS.posIterations);

    // 6. Validity
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(x[i]) || !Number.isFinite(y[i]) || !Number.isFinite(a[i]) || !Number.isFinite(vx[i]) || !Number.isFinite(w[i])) {
        this.recover();
        this.updateTrig();
        return false;
      }
      // keep angles bounded for precision
      if (a[i] > 1e4 || a[i] < -1e4) { a[i] = wrapAngle(a[i]); this.tOk[i] = 0; }
    }
    this.updateTrigCached();
    return true;
  }

  projectJoints(iterations: number): void {
    const { x, y, a, invM, invI, tC, tS, tOk } = this;
    // cos/sin of each angle are computed once and reused until that angle
    // changes (same inputs, so results are identical to computing them inline)
    tOk.fill(0);
    for (let it = 0; it < iterations; it++) {
      for (let i = 1; i < this.n; i++) {
        const p = this.parent[i];
        if (!tOk[p]) { tC[p] = Math.cos(a[p]); tS[p] = Math.sin(a[p]); tOk[p] = 1; }
        if (!tOk[i]) { tC[i] = Math.cos(a[i]); tS[i] = Math.sin(a[i]); tOk[i] = 1; }
        const rax = tC[p] * this.pAnchor[i], ray = tS[p] * this.pAnchor[i];
        const rbx = -tC[i] * this.len[i] * 0.5, rby = -tS[i] * this.len[i] * 0.5;
        const cx = x[i] + rbx - (x[p] + rax);
        const cy = y[i] + rby - (y[p] + ray);
        if (cx * cx + cy * cy < 1e-10) continue;
        const mA = invM[p], mB = invM[i], iA = invI[p], iB = invI[i];
        const k11 = mA + mB + iA * ray * ray + iB * rby * rby;
        const k12 = -iA * rax * ray - iB * rbx * rby;
        const k22 = mA + mB + iA * rax * rax + iB * rbx * rbx;
        const det = k11 * k22 - k12 * k12;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const lx = -(k22 * cx - k12 * cy) * inv;
        const ly = -(-k12 * cx + k11 * cy) * inv;
        x[p] -= lx * mA; y[p] -= ly * mA; a[p] -= iA * (rax * ly - ray * lx);
        x[i] += lx * mB; y[i] += ly * mB; a[i] += iB * (rbx * ly - rby * lx);
        tOk[p] = 0; tOk[i] = 0;
      }
    }
  }

  /** Refresh cs/sn after projectJoints, reusing its trig cache where still valid. */
  updateTrigCached(): void {
    const { a, tC, tS, tOk } = this;
    for (let i = 0; i < this.n; i++) {
      if (tOk[i]) { this.cs[i] = tC[i]; this.sn[i] = tS[i]; }
      else { this.cs[i] = Math.cos(a[i]); this.sn[i] = Math.sin(a[i]); }
    }
  }

  updateTrig(): void {
    for (let i = 0; i < this.n; i++) { this.cs[i] = Math.cos(this.a[i]); this.sn[i] = Math.sin(this.a[i]); }
  }

  /** Reset to rest pose around the root after numerical failure. */
  recover(): void {
    let x0 = this.x[0], y0 = this.y[0], a0 = this.a[0];
    if (!Number.isFinite(x0) || !Number.isFinite(y0)) { x0 = 0; y0 = 0; }
    if (!Number.isFinite(a0)) a0 = 0;
    this.place(x0, y0, a0);
  }

  /** Max joint separation error (for tests/diagnostics). */
  maxJointError(): number {
    let e = 0;
    for (let i = 1; i < this.n; i++) {
      const p = this.parent[i];
      const ax = this.x[p] + Math.cos(this.a[p]) * this.pAnchor[i];
      const ay = this.y[p] + Math.sin(this.a[p]) * this.pAnchor[i];
      const bx = this.x[i] - Math.cos(this.a[i]) * this.len[i] * 0.5;
      const by = this.y[i] - Math.sin(this.a[i]) * this.len[i] * 0.5;
      e = Math.max(e, Math.hypot(ax - bx, ay - by));
    }
    return e;
  }

  /** Translate all segments (used by spawn placement). */
  translate(dx: number, dy: number) {
    for (let i = 0; i < this.n; i++) { this.x[i] += dx; this.y[i] += dy; }
  }
}

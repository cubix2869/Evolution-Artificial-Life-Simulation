import { describe, it, expect } from 'vitest';
import { Body, PHYS } from '../src/sim/body';
import { Rng } from '../src/sim/rng';
import { SimpleIdSource, randomGenome, Genome } from '../src/sim/genome';

function worm(): Genome {
  const rng = new Rng(7);
  const ids = new SimpleIdSource();
  const g = randomGenome('vermiform', rng, ids);
  for (const s of g.segments) { s.strength = 0.8; s.stiffness = 0.8; s.range = 0.8; s.aniso = 6; }
  return g;
}

function drive(b: Body, steps: number, phaseLag = 1.0, freq = 1.2) {
  let t = 0;
  for (let k = 0; k < steps; k++) {
    for (let i = 1; i < b.n; i++) b.target[i] = 0.7 * Math.sin(2 * Math.PI * freq * t - i * phaseLag);
    b.step(PHYS.dt, 1);
    t += PHYS.dt;
  }
}

describe('articulated physics', () => {
  it('keeps segments connected under actuation', () => {
    const b = new Body(worm(), 0, 0, 0);
    drive(b, 600);
    expect(b.maxJointError()).toBeLessThan(0.5);
  });

  it('cannot translate its centre of mass without environmental resistance', () => {
    const b = new Body(worm(), 0, 0, 0);
    b.noDrag = true;
    const c0 = b.com({ x: 0, y: 0 });
    const start = { ...c0 };
    drive(b, 600);
    const c1 = b.com({ x: 0, y: 0 });
    expect(Math.hypot(c1.x - start.x, c1.y - start.y)).toBeLessThan(0.5);
    const m = b.linearMomentum();
    expect(Math.hypot(m.px, m.py)).toBeLessThan(1e-6);
  });

  it('travelling-wave actuation produces net displacement through anisotropic resistance', () => {
    const b = new Body(worm(), 0, 0, 0);
    const c0 = { ...b.com({ x: 0, y: 0 }) };
    drive(b, 600);
    const c1 = b.com({ x: 0, y: 0 });
    const d = Math.hypot(c1.x - c0.x, c1.y - c0.y);
    expect(d).toBeGreaterThan(5);
  });

  it('isotropic resistance (aniso=1) yields much less propulsion', () => {
    const g = worm();
    const b1 = new Body(g, 0, 0, 0);
    const c0 = { ...b1.com({ x: 0, y: 0 }) };
    drive(b1, 600);
    const c1 = b1.com({ x: 0, y: 0 });
    const dAniso = Math.hypot(c1.x - c0.x, c1.y - c0.y);
    for (const s of g.segments) s.aniso = 1;
    const b2 = new Body(g, 0, 0, 0);
    const d0 = { ...b2.com({ x: 0, y: 0 }) };
    drive(b2, 600);
    const d1 = b2.com({ x: 0, y: 0 });
    const dIso = Math.hypot(d1.x - d0.x, d1.y - d0.y);
    expect(dIso).toBeLessThan(dAniso * 0.5);
  });

  it('clamps motor torque to the genetic maximum', () => {
    const b = new Body(worm(), 0, 0, 0);
    for (let i = 1; i < b.n; i++) b.target[i] = 100;
    b.step(PHYS.dt, 1);
    for (let i = 1; i < b.n; i++) expect(Math.abs(b.torque[i])).toBeLessThanOrEqual(b.maxT[i] + 1e-9);
  });

  it('recovers from invalid state', () => {
    const b = new Body(worm(), 10, 10, 0);
    b.vx[1] = NaN;
    const ok = b.step(PHYS.dt, 1);
    expect(ok).toBe(false);
    for (let i = 0; i < b.n; i++) expect(Number.isFinite(b.x[i])).toBe(true);
  });
});

import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
describe('bodies under crowding', () => {
  it('joints stay closed for organisms in heavy contact (crowded ecosystem)', () => {
    const s = getPreset('genesis').build();
    s.seed = 'crowd'; s.world.width = 700; s.world.height = 500; s.initialPopulation = 140; s.populationCap = 160;
    const sim = new Simulation(s);
    let worst = 0;
    for (let i = 0; i < 60 * 15; i++) {
      sim.step();
      // founders may spawn overlapping; measure once the first second has resolved that
      if (i > 60 && i % 30 === 0) for (const o of sim.organisms) worst = Math.max(worst, o.body.maxJointError());
    }
    expect(worst).toBeLessThan(1.5);
  }, 60000);
});

describe('oar feathering', () => {
  // a body with one pair of side limbs rowing in phase (a reciprocal stroke)
  function rower(): Genome {
    const rng = new Rng(11);
    const g = randomGenome('bilateral', rng, new SimpleIdSource());
    for (const s of g.segments) { s.strength = 0.8; s.stiffness = 0.8; s.range = 0.8; s.aniso = 6; }
    return g;
  }
  function row(feather: boolean) {
    const b = new Body(rower(), 0, 0, 0);
    b.setFeathering(feather);
    const c0 = b.com({ x: 0, y: 0 }); const x0 = c0.x, y0 = c0.y;
    let t = 0;
    for (let k = 0; k < 900; k++) {
      // every joint swings back and forth with the same waveform: no travelling wave
      for (let i = 1; i < b.n; i++) b.target[i] = 0.7 * Math.sin(2 * Math.PI * 1.2 * t);
      b.step(PHYS.dt, 1);
      t += PHYS.dt;
    }
    const c1 = b.com({ x: 0, y: 0 });
    return { dist: Math.hypot(c1.x - x0, c1.y - y0), joint: b.maxJointError() };
  }
  it('lets a reciprocal limb stroke make headway that it cannot make without feathering', () => {
    const off = row(false), on = row(true);
    expect(on.dist).toBeGreaterThan(off.dist * 3 + 5);
    expect(on.joint).toBeLessThan(0.5);
  });
  it('applies in full to limbs set off-axis and not at all to segments in line with their parent', () => {
    const g = worm();
    for (const sg of g.segments) sg.restAngle = 0;
    g.segments[1].restAngle = Math.PI / 2;
    g.segments[2].restAngle = 0.1;
    const b = new Body(g, 0, 0, 0);
    expect(b.featherK[1]).toBeCloseTo(1 - PHYS.feather, 12);
    expect(b.featherK[2]).toBeGreaterThan(0);
    expect(b.featherK[2]).toBeLessThan((1 - PHYS.feather) * 0.25);
    for (let i = 3; i < b.n; i++) expect(b.featherK[i]).toBe(0);
    b.setFeathering(false);
    for (let i = 1; i < b.n; i++) expect(b.featherK[i]).toBe(0);
  });
});

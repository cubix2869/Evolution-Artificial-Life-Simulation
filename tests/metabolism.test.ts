import { describe, it, expect } from 'vitest';
import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
import { BIRTH_SIZE_RANGE, birthSizeOf, genomeMass } from '../src/sim/genome';
import { ENERGY, Organism } from '../src/sim/organism';

function world(seed: string, opts: { food?: boolean; pop?: number } = {}) {
  const s = getPreset('genesis').build();
  s.seed = seed;
  s.world.width = 900; s.world.height = 600;
  s.initialPopulation = opts.pop ?? 30; s.populationCap = 80;
  s.immigration = 0;
  if (opts.food === false) { s.world.abundance = 0; s.world.regen = 0; }
  return s;
}
const run = (sim: Simulation, seconds: number) => { for (let i = 0; i < seconds * 60; i++) sim.step(); };
const totalEnergy = (sim: Simulation) => sim.organisms.reduce((a, o) => a + o.energy, 0);

describe('metabolism', () => {
  it('organisms lose energy through living and moving', () => {
    // no plants and no predation: the only possible gain would be a free-energy bug
    const st = world('m1', { food: false }); st.predation = false;
    const sim = new Simulation(st);
    for (const o of sim.organisms) o.energy = o.Emax * 0.9;
    const before = new Map(sim.organisms.map((o) => [o.id, o.energy]));
    run(sim, 5);
    for (const o of sim.organisms) expect(o.energy).toBeLessThan(before.get(o.id)!);
    expect(sim.ledger.movement).toBeGreaterThan(0);
    expect(sim.ledger.basal).toBeGreaterThan(0);
  }, 60000);

  it('with no food anywhere, total organism energy never increases (no free-energy loop)', () => {
    const sim = new Simulation(world('m2', { food: false }));
    let prev = totalEnergy(sim);
    for (let s = 0; s < 30; s++) {
      run(sim, 1);
      const now = totalEnergy(sim);
      expect(now).toBeLessThanOrEqual(prev + 1e-6);
      prev = now;
    }
  }, 60000);

  it('consumption removes plant biomass from the world', () => {
    const fed = new Simulation(world('m3', { pop: 60 }));
    const control = new Simulation(world('m3', { pop: 60 }));
    // control world: same terrain, no consumers
    for (const o of control.organisms.slice()) control.kill(o, 'age', false);
    run(fed, 20); run(control, 20);
    expect(fed.ledger.plantEaten).toBeGreaterThan(0);
    expect(fed.world.totalPlant()).toBeLessThan(control.world.totalPlant());
  }, 60000);

  it('reproduction deducts parental energy (investment + construction cost)', () => {
    const sim = new Simulation(world('m4', { pop: 5 }));
    const p = sim.organisms[0];
    p.energy = p.Emax;
    const e0 = p.energy;
    const n0 = sim.organisms.length;
    const child = sim.reproduce(p);
    expect(child).not.toBeNull();
    expect(sim.organisms.length).toBe(n0 + 1);
    const invest = e0 * p.genome.bio.offspringInvest;
    const build = genomeMass(child!.genome) * ENERGY.buildPerMass;
    expect(p.energy).toBeCloseTo(e0 - invest - build, 6);
    expect(child!.energy).toBeCloseTo(Math.min(invest, child!.Emax), 6);
    expect(child!.genome.parentIds).toContain(p.genome.id);
  });

  it('reproduction is refused when it would leave the parent nearly empty', () => {
    const sim = new Simulation(world('m5', { pop: 5 }));
    const p = sim.organisms[0];
    p.energy = p.Emax * 0.3;
    expect(sim.reproduce(p)).toBeNull();
  });

  it('starvation is possible and is recorded as the cause of death', () => {
    const sim = new Simulation(world('m6', { food: false, pop: 10 }));
    const victim = sim.organisms[0];
    victim.energy = 0.5;
    run(sim, 6);
    expect(victim.alive).toBe(false);
    expect(sim.ancestry.get(victim.id)?.cause).toBe('starvation');
  }, 60000);
});

describe('evolution', () => {
  it('laboratory fitness equals the measured centre-of-mass displacement (distance objective, no penalties)', () => {
    const s = getPreset('longwalk').build();
    s.seed = 'fit';
    s.lab.populationSize = 8; s.lab.energyPenalty = 0; s.lab.spinPenalty = 0; s.lab.objective = 'distance';
    const sim = new Simulation(s);
    run(sim, 3);
    for (const o of sim.organisms) {
      const c = o.body.com({ x: 0, y: 0 });
      const measured = Math.hypot(c.x - o.startX, c.y - o.startY);
      const f = sim.labFitness(o);
      expect(f.dist).toBeCloseTo(measured, 9);
      expect(f.fitness).toBeCloseTo(measured, 9);
    }
  });

  it('efficiency trials score measured displacement per unit of energy, and selection raises it', () => {
    const s = getPreset('longwalk').build();
    s.seed = 'eff'; s.lab.populationSize = 24; s.lab.evalTime = 8; s.lab.objective = 'efficiency'; s.lab.spinPenalty = 0;
    const sim = new Simulation(s);
    run(sim, 3);
    for (const o of sim.organisms) {
      const c = o.body.com({ x: 0, y: 0 });
      const measured = Math.hypot(c.x - o.startX, c.y - o.startY);
      expect(o.energyUsed).toBeGreaterThan(0);
      expect(sim.labFitness(o).fitness).toBeCloseTo((measured / (o.energyUsed + 1)) * 100, 9);
    }
    run(sim, 8 * 12);
    const st = sim.labStats;
    const early = st.slice(0, 2).reduce((a, x) => a + x.mean, 0) / 2;
    const late = st.slice(-3).reduce((a, x) => a + x.mean, 0) / 3;
    expect(late).toBeGreaterThan(early);
  }, 120000);

  it('selection in the laboratory improves the best measured displacement over generations', () => {
    const s = getPreset('longwalk').build();
    s.seed = 'select';
    s.lab.populationSize = 24; s.lab.evalTime = 8;
    const sim = new Simulation(s);
    run(sim, 8 * 12 + 1);
    const st = sim.labStats;
    expect(st.length).toBeGreaterThanOrEqual(10);
    const early = Math.max(...st.slice(0, 2).map((x) => x.best));
    const late = Math.max(...st.slice(-3).map((x) => x.best));
    expect(late).toBeGreaterThan(early);
  }, 120000);

  it('the laboratory reseeds instead of stalling when every trial individual dies', () => {
    for (const objective of ['distance', 'target'] as const) {
      const s = getPreset('longwalk').build();
      s.seed = 'reseed'; s.lab.populationSize = 6; s.lab.evalTime = 2; s.lab.objective = objective;
      const sim = new Simulation(s);
      run(sim, 1);
      for (const o of sim.organisms.slice()) sim.kill(o, 'starvation', false);
      expect(sim.organisms.length).toBe(0);
      run(sim, 1.5);
      expect(sim.organisms.length).toBe(objective === 'target' ? 12 : 6);
      run(sim, 2);
      expect(sim.labStats.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('target trials run each genome twice from mirrored starts and score it on the mean', () => {
    const s = getPreset('longwalk').build();
    s.seed = 'pair';
    s.lab.populationSize = 6; s.lab.objective = 'target'; s.lab.evalTime = 4;
    const sim = new Simulation(s);
    const check = () => {
      expect(sim.organisms.length).toBe(12);
      for (const o of sim.organisms) {
        const twin = sim.byId.get(sim.labPair.get(o.id)!)!;
        expect(twin).toBeDefined();
        expect(twin.genome.segments.length).toBe(o.genome.segments.length);
        expect(twin.genome.brain.wOut).toEqual(o.genome.brain.wOut);
        // same start point (root), opposite headings
        expect(Math.hypot(twin.body.x[0] - o.body.x[0], twin.body.y[0] - o.body.y[0])).toBeLessThan(1e-6);
        const dh = Math.atan2(Math.sin(twin.body.a[0] - o.body.a[0]), Math.cos(twin.body.a[0] - o.body.a[0]));
        expect(Math.abs(Math.abs(dh) - Math.PI)).toBeLessThan(1e-9);
        // every start is 300 units from the target
        expect(Math.hypot(o.body.x[0] - sim.labTarget.x, o.body.y[0] - sim.labTarget.y)).toBeCloseTo(300, 0);
      }
    };
    check();
    for (let i = 0; i < 4 * 60 + 10 && sim.labGeneration === 0; i++) sim.step();
    expect(sim.labGeneration).toBe(1);
    expect(sim.labStats.length).toBe(1);
    check();
    // the pairing survives a save
    const back = Simulation.deserialize(JSON.parse(JSON.stringify(sim.serialize())));
    expect(Array.from(back.labPair.entries())).toEqual(Array.from(sim.labPair.entries()));
    // switching objective restarts the generation: one body per genome, then pairs again
    sim.setSetting('lab.objective', 'distance');
    expect(sim.organisms.length).toBe(6);
    expect(sim.labPair.size).toBe(0);
    sim.setSetting('lab.objective', 'target');
    check();
  });

  it('rhythmic motor control strokes each joint at the oscillator frequency with brain-set amplitude', () => {
    const s = world('cpg', { pop: 4 });
    s.cpg = true;
    const sim = new Simulation(s);
    const o = sim.organisms.find((x) => x.body.n >= 3)!;
    expect(o.cpg).toBe(true);
    // a fully negative output silences the joint, a fully positive one gives the full range
    o.brain.output.fill(-1);
    o.physics(1 / 60, sim.world, 3.3);
    for (let i = 1; i < o.body.n; i++) expect(o.body.target[i]).toBeCloseTo(0, 12);
    o.brain.output.fill(1);
    const seen = new Set<number>();
    for (let k = 0; k < 30; k++) { o.physics(1 / 60, sim.world, 3.3 + k * 0.05); seen.add(+o.body.target[1].toFixed(6)); expect(Math.abs(o.body.target[1])).toBeLessThanOrEqual(o.body.range[1] + 1e-12); }
    expect(seen.size).toBeGreaterThan(10);
    // exact continuation after a save with the rule on
    run(sim, 2);
    const back = Simulation.deserialize(JSON.parse(JSON.stringify(sim.serialize())));
    run(sim, 3); run(back, 3);
    expect(back.organisms.map((x) => x.body.x[0])).toEqual(sim.organisms.map((x) => x.body.x[0]));
  });

  it('diffusing odour spreads the smell of a patch and restores exactly from a save', () => {
    const s = world('odour', { pop: 20 });
    s.odour = true;
    const sim = new Simulation(s);
    run(sim, 1);
    const w = sim.world;
    expect(w.odourR).not.toBeNull();
    // the blur conserves the mean and is smoother than the raw field
    const mean = (a: Float32Array) => a.reduce((x, y) => x + y, 0) / a.length;
    expect(Math.abs(mean(w.odourR!) - mean(w.R)) / mean(w.R)).toBeLessThan(0.05);
    const rough = (a: Float32Array) => { let t = 0; for (let i = 1; i < a.length; i++) t += Math.abs(a[i] - a[i - 1]); return t; };
    expect(rough(w.odourR!)).toBeLessThan(rough(w.R) * 0.6);
    run(sim, 2);
    const back = Simulation.deserialize(JSON.parse(JSON.stringify(sim.serialize())));
    expect(Array.from(back.world.odourR!)).toEqual(Array.from(sim.world.odourR!));
    run(sim, 3); run(back, 3);
    expect(back.organisms.map((x) => x.body.x[0])).toEqual(sim.organisms.map((x) => x.body.x[0]));
    // off by default
    const off = new Simulation(world('odour', { pop: 20 }));
    run(off, 1);
    expect(off.world.odourR).toBeNull();
  });

  it('population statistics match the actual population and ancestry stays consistent', () => {
    const sim = new Simulation(world('stats', { pop: 50 }));
    run(sim, 60);
    const hud = sim.hud(1, 1, 0);
    expect(hud.population).toBe(sim.organisms.length);
    for (const o of sim.organisms) {
      const r = sim.ancestry.get(o.id);
      expect(r).toBeDefined();
      expect(r!.generation).toBe(o.genome.generation);
      if (r!.parentId) {
        const p = sim.ancestry.get(r!.parentId);
        if (p) expect(r!.generation).toBeGreaterThan(p.generation);
      }
    }
  }, 120000);
});

import { formKey } from '../src/sim/engine';
import { mutateGenome } from '../src/sim/mutation';
import { cloneGenome } from '../src/sim/genome';
describe('morphological innovation tracker', () => {
  it('reports a new body form only once it has spread to 12 living carriers', () => {
    const sim = new Simulation(world('innov', { pop: 20 }));
    const parent = sim.organisms[0];
    const known = new Set(sim.organisms.map((o) => formKey(o.genome)));
    // find a structurally new descendant form
    let g = cloneGenome(parent.genome);
    for (let k = 0; k < 400 && known.has(formKey(g)); k++) g = mutateGenome(g, sim.rng, sim.ids, { rate: 3, intensity: 2, structural: true });
    expect(known.has(formKey(g))).toBe(false);
    g.generation = parent.genome.generation + 1;
    for (let k = 0; k < 11; k++) sim.addOrganism(cloneGenome(g), parent.x + k * 20, parent.y, 0, parent, false, 0.6);
    expect(sim.innovations.length).toBe(0); // 11 carriers: not yet an innovation
    sim.addOrganism(cloneGenome(g), parent.x, parent.y + 30, 0, parent, false, 0.6);
    expect(sim.innovations.length).toBe(1);
    expect(sim.innovations[0].text).toMatch(/12 living carriers/);
    sim.addOrganism(cloneGenome(g), parent.x, parent.y + 60, 0, parent, false, 0.6);
    expect(sim.innovations.length).toBe(1); // reported once
  });
});

describe('developmental growth', () => {
  it('offspring are born small, pay to grow, reach adult size before reproducing, and survive a save', () => {
    const s = world('dev-1', { pop: 30 });
    s.development = true;
    const sim = new Simulation(s);
    const parent = sim.organisms[0];
    parent.energy = parent.Emax;
    const adultMass = parent.mass;
    const child = sim.reproduce(parent)!;
    expect(child).toBeTruthy();
    const bs = birthSizeOf(child.genome);
    expect(child.growth).toBeCloseTo(bs, 9);
    expect(bs).toBeLessThan(0.7); // one mutation step from the 0.6 default at most
    expect(child.mass).toBeLessThan(genomeMass(child.genome) * 0.5);
    expect(child.energy).toBeLessThanOrEqual(child.Emax + 1e-9);
    // never reproduces while juvenile
    child.repro = 1;
    for (let i = 0; i < 60 * 40 && child.alive; i++) {
      child.energy = Math.max(child.energy, child.Emax * 0.9);
      sim.step();
      if (child.growth < 1) expect(child.offspring).toBe(0);
    }
    if (child.alive) {
      expect(child.growth).toBeGreaterThan(bs);
      // body segments stay connected after regrowth
      const b = child.body;
      for (let i = 1; i < b.n; i++) expect(Math.hypot(b.x[i] - b.x[b.parent[i]], b.y[i] - b.y[b.parent[i]])).toBeLessThan((b.len[i] + b.len[b.parent[i]]) * 0.75);
    }
    expect(adultMass).toBeGreaterThan(0);
    const back = Simulation.deserialize(JSON.parse(JSON.stringify(sim.serialize())));
    for (const o of sim.organisms) {
      const c = back.byId.get(o.id)!;
      expect(c.growth).toBe(o.growth);
      expect(c.mass).toBeCloseTo(o.mass, 9);
    }
    run(sim, 5); run(back, 5);
    expect(back.organisms.map((o) => o.x)).toEqual(sim.organisms.map((o) => o.x));
  });
});

describe('developmental morphology', () => {
  it('deep segments start as buds and grow out in order of depth', async () => {
    const { budFactor, BUD_MIN, developedMass, segmentDepths } = await import('../src/sim/body');
    // root and first ring are formed at birth; deeper segments are buds
    expect(budFactor(0, 4, 0.6)).toBe(1);
    expect(budFactor(1, 4, 0.6)).toBe(1);
    expect(budFactor(2, 4, 0.6)).toBe(BUD_MIN);
    expect(budFactor(4, 4, 0.6)).toBe(BUD_MIN);
    // the shallower bud grows out first
    expect(budFactor(2, 4, 0.75)).toBeGreaterThan(budFactor(4, 4, 0.75));
    for (const d of [0, 1, 2, 3, 4]) expect(budFactor(d, 4, 1)).toBe(1);
    const s = world('dev-buds', { pop: 30 });
    s.development = true;
    const sim = new Simulation(s);
    const parent = sim.organisms.find((o) => Math.max(...segmentDepths(o.genome)) >= 2)!;
    parent.energy = parent.Emax;
    const child = sim.reproduce(parent)!;
    const depths = segmentDepths(child.genome);
    const deep = depths.findIndex((d) => d >= 2);
    expect(deep).toBeGreaterThan(0);
    const bs = birthSizeOf(child.genome);
    expect(child.growth).toBe(bs);
    expect(child.body.len[deep]).toBeCloseTo(child.genome.segments[deep].length * bs * BUD_MIN, 6);
    expect(child.mass).toBeCloseTo(developedMass(child.genome, bs), 9);
    child.setGrowth(1);
    expect(child.body.len[deep]).toBeCloseTo(child.genome.segments[deep].length, 9);
    expect(child.mass).toBeCloseTo(genomeMass(child.genome), 9);
  });

  it('birth size is a heritable gene that only varies with developmental growth on', async () => {
    const { developedMass } = await import('../src/sim/body');
    // off: genomes never carry it and offspring are born at adult size
    const off = new Simulation(world('dev-bs', { pop: 30 }));
    run(off, 60);
    expect(off.organisms.every((o) => o.genome.birthSize === undefined && o.growth === 1)).toBe(true);
    // on: every offspring carries it; it mutates, stays in range and sets the birth scale
    const s = world('dev-bs', { pop: 30 });
    s.development = true;
    s.mutation.rate = 6; // mutate often so variation shows up quickly
    const sim = new Simulation(s);
    const parent = sim.organisms[0];
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      parent.energy = parent.Emax; parent.lastRepro = -1e9;
      const child = sim.reproduce(parent);
      if (!child) continue;
      const bs = child.genome.birthSize!;
      expect(bs).toBeGreaterThanOrEqual(BIRTH_SIZE_RANGE[0]);
      expect(bs).toBeLessThanOrEqual(BIRTH_SIZE_RANGE[1]);
      expect(child.growth).toBe(bs);
      expect(child.mass).toBeCloseTo(developedMass(child.genome, bs), 9);
      seen.add(bs);
    }
    expect(seen.size).toBeGreaterThan(1);
    // a larger birth size costs the parent more construction energy
    const g = { ...sim.organisms[1].genome };
    expect(developedMass({ ...g, birthSize: 0.9 }, 0.9)).toBeGreaterThan(developedMass({ ...g, birthSize: 0.4 }, 0.4));
  });
});

describe('predation', () => {
  function pair(gap: number, diet: number) {
    const s = world('pred-1', { pop: 2, food: false });
    s.world.width = 600; s.world.height = 400;
    const sim = new Simulation(s);
    const [P, V] = sim.organisms;
    P.genome.bio.diet = diet;
    // place the prey's root segment just beyond the predator's mouth
    const m = P.mouth();
    const d = V.body.rad[0] + gap;
    const ang = P.heading;
    V.body.place(m.x + Math.cos(ang) * d, m.y + Math.sin(ang) * d, ang + Math.PI / 2);
    P.energy = P.Emax * 0.5; V.energy = V.Emax * 0.8;
    return { sim, P, V };
  }
  const tick = (sim: Simulation, P: Organism) => {
    const x = sim as any;
    x.hash.build(sim.organisms, sim.world.W, sim.world.H);
    x.updateBounds();
    P.feed = 1; P.repro = -1;
    x.biology(1 / 15);
  };

  it('a carnivore with prey at its mouth drains it, gaining less than the prey loses', () => {
    const { sim, P, V } = pair(1, 0.9);
    const e0 = V.energy, p0 = P.energy;
    tick(sim, P);
    expect(V.energy).toBeLessThan(e0);
    expect(sim.ledger.predationGain).toBeGreaterThan(0);
    expect(sim.ledger.predationGain).toBeLessThan(sim.ledger.predationDrained);
    expect(V.lastAttacked).toBe(sim.time);
    expect(P.energy - p0).toBeLessThan(e0 - V.energy);
  });

  it('no bite when the prey is out of reach, or the organism is a herbivore, or predation is off', () => {
    const far = pair(12, 0.9); tick(far.sim, far.P);
    expect(far.sim.ledger.predationDrained).toBe(0);
    const herb = pair(1, 0.1); tick(herb.sim, herb.P);
    expect(herb.sim.ledger.predationDrained).toBe(0);
    const off = pair(1, 0.9); off.sim.settings.predation = false; tick(off.sim, off.P);
    expect(off.sim.ledger.predationDrained).toBe(0);
  });
});

import { describe, it, expect } from 'vitest';
import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
import { genomeMass } from '../src/sim/genome';
import { ENERGY } from '../src/sim/organism';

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
    const sim = new Simulation(world('m1', { food: false }));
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

import { describe, it, expect } from 'vitest';
import { Simulation } from '../src/sim/engine';
import { getPreset, defaultSettings } from '../src/sim/config';
import { History } from '../src/sim/history';
import { Ancestry } from '../src/sim/ancestry';
import { World } from '../src/sim/world';
import { Rng } from '../src/sim/rng';

function small(seed = 'eco') {
  const s = getPreset('genesis').build();
  s.seed = seed;
  s.world.width = 900; s.world.height = 600;
  s.initialPopulation = 40; s.populationCap = 80;
  return s;
}
const run = (sim: Simulation, seconds: number) => { for (let i = 0; i < seconds * 60; i++) sim.step(); };

describe('simulation engine', () => {
  it('runs without producing NaN state', () => {
    const sim = new Simulation(small());
    run(sim, 30);
    expect(sim.organisms.length).toBeGreaterThan(0);
    for (const o of sim.organisms) {
      expect(Number.isFinite(o.energy)).toBe(true);
      for (let i = 0; i < o.body.n; i++) { expect(Number.isFinite(o.body.x[i])).toBe(true); expect(Number.isFinite(o.body.y[i])).toBe(true); }
    }
  }, 60000);

  it('is deterministic for the same seed', () => {
    const a = new Simulation(small('det')), b = new Simulation(small('det'));
    run(a, 10); run(b, 10);
    expect(a.organisms.length).toBe(b.organisms.length);
    const pa = a.organisms.map((o) => o.body.x[0].toFixed(4));
    const pb = b.organisms.map((o) => o.body.x[0].toFixed(4));
    expect(pa).toEqual(pb);
  }, 60000);

  it('energy never exceeds capacity and organisms below zero energy are removed', () => {
    const sim = new Simulation(small('energy'));
    for (let s = 0; s < 20; s++) {
      run(sim, 1);
      for (const o of sim.organisms) {
        expect(o.energy).toBeLessThanOrEqual(o.Emax + 1e-6);
        expect(o.energy).toBeGreaterThan(-1e-6);
      }
    }
  }, 60000);

  it('reproduction produces offspring with recorded lineage', () => {
    const sim = new Simulation(small('repro'));
    run(sim, 90);
    const born = sim.organisms.filter((o) => o.genome.generation > 0);
    if (born.length === 0) return; // stochastic; covered by the long-run script
    const child = born[0];
    const line = sim.ancestry.lineage(child.id);
    expect(line.length).toBeGreaterThan(1);
    expect(line[1].id).toBe(sim.ancestry.get(child.id)!.parentId);
  }, 120000);

  it('save / load round-trip restores the experiment and continues deterministically', () => {
    const sim = new Simulation(small('save'));
    run(sim, 24); // the 30 s maintenance pass falls inside the continued run below
    const json = JSON.parse(JSON.stringify(sim.serialize()));
    const back = Simulation.deserialize(json);
    expect(back.time).toBeCloseTo(sim.time, 6);
    expect(back.organisms.length).toBe(sim.organisms.length);
    run(sim, 10); run(back, 10);
    expect(back.organisms.length).toBe(sim.organisms.length);
    // bit-exact continuation: every organism ends in exactly the same place
    expect(back.organisms.map((o) => o.body.x[0])).toEqual(sim.organisms.map((o) => o.body.x[0]));
    expect(back.organisms.map((o) => o.energy)).toEqual(sim.organisms.map((o) => o.energy));
  }, 60000);

  it('stores dead ancestors as changes from their parent and restores every lineage genome exactly', () => {
    const sim = new Simulation(small('anc'));
    run(sim, 40);
    const d = sim.serialize();
    const recs = d.ancestry.records as { id: number; genome: unknown; gd?: unknown }[];
    expect(recs.some((r) => r.gd)).toBe(true);
    const back = Simulation.deserialize(JSON.parse(JSON.stringify(d)));
    for (const [id, r] of sim.ancestry.records) expect(JSON.parse(JSON.stringify(back.ancestry.get(id)!.genome))).toEqual(JSON.parse(JSON.stringify(r.genome)));
    // and the whole saved state matches after continuing, ancestry included
    run(sim, 5); run(back, 5);
    const strip = (x: unknown) => JSON.stringify(x).replace(/"savedAt":\d+/, '');
    expect(strip(back.serialize())).toBe(strip(sim.serialize()));
  }, 90000);

  it('rejects files that are not experiments or are from a newer version', () => {
    expect(() => Simulation.deserialize({ hello: 1 })).toThrow();
    const sim = new Simulation(small('ver'));
    const d = sim.serialize();
    expect(() => Simulation.deserialize({ ...d, version: 999 })).toThrow(/newer/);
  });

  it('lab mode runs trials and advances generations', () => {
    const s = getPreset('longwalk').build();
    s.lab.populationSize = 12;
    s.lab.evalTime = 4;
    const sim = new Simulation(s);
    run(sim, 10);
    expect(sim.labGeneration).toBeGreaterThanOrEqual(2);
    expect(sim.labStats.length).toBeGreaterThanOrEqual(2);
  }, 60000);
});

describe('world', () => {
  it('plant biomass stays within carrying capacity', () => {
    const s = defaultSettings();
    s.world.width = 600; s.world.height = 400;
    const w = new World(s.world, new Rng('w'));
    for (let i = 0; i < 400; i++) w.update(0.2);
    for (let i = 0; i < w.R.length; i++) {
      expect(w.R[i]).toBeGreaterThanOrEqual(0);
      expect(w.R[i]).toBeLessThanOrEqual(w.K[i] * 1.0001 + 1e-3);
    }
  });

  it('serializes and deserializes fields', () => {
    const s = defaultSettings();
    s.world.width = 600; s.world.height = 400;
    const w = new World(s.world, new Rng('ws'));
    const back = World.deserialize(JSON.parse(JSON.stringify(w.serialize())));
    expect(Array.from(back.rock)).toEqual(Array.from(w.rock));
  });
});

describe('species records', () => {
  it('track living members, and mark and log a cluster extinct when its last member dies', () => {
    const sim = new Simulation(small('species'));
    run(sim, 20);
    const counts = new Map<number, number>();
    for (const o of sim.organisms) counts.set(o.speciesId, (counts.get(o.speciesId) ?? 0) + 1);
    for (const sp of sim.species.living()) expect(sp.population).toBe(counts.get(sp.id) ?? 0);
    for (const [id, n] of counts) expect(sim.species.byId.get(id)!.population).toBe(n);
    // remove every member of the largest cluster
    const [target] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    for (const o of sim.organisms.filter((x) => x.speciesId === target)) sim.kill(o, 'starvation', false);
    const sp = sim.species.byId.get(target)!;
    expect(sp.population).toBe(0);
    expect(sp.extinct).toBe(true);
    expect(sp.extinctAt).toBeCloseTo(sim.time, 9);
    expect(sp.peak).toBeGreaterThanOrEqual(counts.get(target)!);
    expect(sim.timeline.some((e) => e.kind === 'extinction' && e.label === `${sp.name} extinct`)).toBe(true);
    expect(sim.species.living().some((x) => x.id === target)).toBe(false);
  });
});

describe('organism tool', () => {
  it('spawns random, cloned and imported organisms as marked manual interventions, and rejects bad input', () => {
    const sim = new Simulation(small('spawn'));
    const w = sim.world;
    const n0 = sim.organisms.length;
    const r = sim.spawn('random', w.W / 2, w.H / 2, { arch: 'radial', count: 3 });
    expect(r.length).toBe(3);
    for (const o of r) { expect(o.genome.architecture).toBe('radial'); expect(o.manual).toBe(true); }
    const src = sim.organisms[0];
    const c = sim.spawn('clone', w.W / 2, w.H / 2, { sourceId: src.id });
    expect(c.length).toBe(1);
    expect(c[0].genome.parentIds).toEqual([src.genome.id]);
    expect(c[0].genome.id).not.toBe(src.genome.id);
    expect(c[0].genome.segments.length).toBe(src.genome.segments.length);
    const imported = JSON.parse(JSON.stringify(src.genome));
    imported.engineered = true;
    const g = sim.spawn('genome', w.W / 2, w.H / 2, { genome: imported, count: 2, label: 'test import' });
    expect(g.length).toBe(2);
    for (const o of g) expect(o.genome.engineered).toBe(true);
    expect(sim.spawn('clone', 0, 0, { sourceId: 987654321 }).length).toBe(0);
    expect(sim.spawn('genome', 0, 0, { genome: { nonsense: true } as any }).length).toBe(0);
    expect(sim.spawn('random', w.W / 2, w.H / 2, { count: 500 }).length).toBe(50); // capped
    expect(sim.organisms.length).toBe(n0 + 3 + 1 + 2 + 50);
    expect(sim.interventions.filter((e) => e.kind.startsWith('Spawn: ')).map((e) => e.kind)).toEqual(['Spawn: random', 'Spawn: clone', 'Spawn: test import', 'Spawn: random']);
    run(sim, 2);
    for (const o of sim.organisms) expect(Number.isFinite(o.x) && Number.isFinite(o.energy)).toBe(true);
  });
});

describe('brushes', () => {
  it('paint plants, rock, resistance and temperature within their limits', () => {
    const s = getPreset('genesis').build();
    const w = new World({ ...s.world, width: 640, height: 640 }, new Rng('brush'));
    // pick a dry land cell well inside the map
    let x = 320, y = 320;
    for (let k = 0; k < 400 && (w.isWater(w.idx(x, y)) || w.rock[w.idx(x, y)]); k++) { x = 120 + ((k * 37) % 400); y = 120 + ((k * 91) % 400); }
    const i = w.idx(x, y);
    expect(w.paintResource(x, y, 40, 1e6, 0)).toBeGreaterThan(0);
    expect(w.R[i]).toBeCloseTo(200 * 2.5, 3); // capped at 2.5 × the plant maximum
    w.paintResource(x, y, 40, -1e6, 0);
    expect(w.R[i]).toBe(0);
    for (let k = 0; k < 20; k++) { w.paintResistance(x, y, 40, 1); w.paintTemperature(x, y, 40, 1); }
    expect(w.resist[i]).toBeLessThanOrEqual(3);
    expect(w.tempOff[i]).toBeLessThanOrEqual(1.5);
    expect(w.temperatureAt(i)).toBeGreaterThan(w.temperatureAt(w.idx(x + 200 < 640 ? x + 200 : x - 200, y)));
    for (let k = 0; k < 40; k++) { w.paintResistance(x, y, 40, -1); w.paintTemperature(x, y, 40, -1); }
    expect(w.resist[i]).toBeGreaterThanOrEqual(0.5);
    expect(w.tempOff[i]).toBeGreaterThanOrEqual(-1.5);
    w.paintResource(x, y, 40, 100, 0);
    const v = w.terrainVersion;
    w.paintRock(x, y, 20, true);
    expect(w.rock[i]).toBe(1);
    expect(w.R[i]).toBe(0); // rock clears plants
    expect(w.terrainVersion).toBe(v + 1); // so the renderer redraws the terrain
    w.paintRock(x, y, 20, false);
    expect(w.rock[i]).toBe(0);
  });
});

describe('climate drift', () => {
  it('is off by default, changes temperature and moisture slowly when on, and survives a save', () => {
    const s = getPreset('genesis').build();
    const off = new World({ ...s.world, width: 320, height: 320, climateDrift: undefined }, new Rng('cd'));
    const on = new World({ ...s.world, width: 320, height: 320, climateDrift: 1 }, new Rng('cd'));
    const temps: number[] = [], moist: number[] = [];
    for (let t = 0; t <= 6000; t += 60) {
      off.time = t; on.time = t;
      off.update(0.2); on.update(0.2);
      expect(off.globalTempOff).toBe(0);
      temps.push(on.globalTempOff); moist.push(on.moistMul);
    }
    expect(Math.max(...temps) - Math.min(...temps)).toBeGreaterThan(0.3);
    expect(Math.min(...moist)).toBeLessThan(0.75);
    // slow: under 0.05 per minute (the default seasonal cycle moves up to about 0.08 per minute)
    for (let i = 1; i < temps.length; i++) expect(Math.abs(temps[i] - temps[i - 1])).toBeLessThan(0.05);
    const back = World.deserialize(JSON.parse(JSON.stringify(on.serialize())));
    expect(back.climatePhase).toBe(on.climatePhase);
    back.time = on.time = 6100; back.update(0.2); on.update(0.2);
    expect(back.globalTempOff).toBe(on.globalTempOff);
  });
});

describe('history and ancestry', () => {
  it('history stays bounded by compacting old samples', () => {
    const h = new History(100, 1);
    for (let t = 0; t < 5000; t++) h.push(t, { population: t }, {});
    expect(h.t.length).toBeLessThan(100);
    expect(h.interval).toBeGreaterThan(1);
    const csv = h.toCSV().split('\n');
    expect(csv[0].startsWith('time,')).toBe(true);
  });

  it('pruning keeps the ancestry of living organisms', () => {
    const a = new Ancestry();
    a.limit = 10;
    const rec = (id: number, parentId: number) => ({ id, parentId, parent2Id: 0, generation: 0, speciesId: 1, born: id, died: -1, cause: null, segments: 1, mass: 1, offspring: 0, manual: false, genome: null as any, hue: 0 });
    for (let i = 1; i <= 50; i++) a.add(rec(i, i > 1 && i <= 20 ? i - 1 : 0) as any);
    a.prune([20]);
    for (let i = 1; i <= 20; i++) expect(a.get(i)).toBeDefined();
  });
});

import { pickEvictions, MAX_SAVES } from '../src/persistence/db';
describe('storage bounds', () => {
  it('evicts oldest autosaves first and keeps the total bounded', () => {
    const metas = Array.from({ length: 20 }, (_, i) => ({ id: String(i), auto: i % 2 === 0, savedAt: i }));
    const victims = pickEvictions(metas, MAX_SAVES);
    expect(metas.length - victims.length).toBe(MAX_SAVES);
    // 10 autosaves exist; the 8 oldest of them are removed and every manual save survives
    expect(victims.every((v) => v.auto)).toBe(true);
    expect(victims.map((v) => v.savedAt)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(pickEvictions(metas.slice(0, 5), MAX_SAVES)).toEqual([]);
  });

  it('a long-running experiment save stays a bounded size', () => {
    const sim = new Simulation(small('size'));
    run(sim, 60);
    const bytes = JSON.stringify(sim.serialize()).length;
    expect(bytes).toBeLessThan(12_000_000);
  }, 120000);
});

describe('environmental events', () => {
  const sum = (a: ArrayLike<number>) => { let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return t; };
  const types = ['drought', 'heatwave', 'coldsnap', 'bloom', 'toxic', 'flood', 'obstacle', 'fragmentation', 'depletion'] as const;
  it('each of the nine events changes the world as described and the run stays finite', () => {
    const base = new Simulation(small('events'));
    run(base, 40);
    const bw = base.world as any;
    for (const type of types) {
      const sim = new Simulation(small('events'));
      const w = sim.world as any;
      const cx = w.W / 2, cy = w.H / 2, ci = w.idx(cx, cy);
      const R0 = sum(w.R), rock0 = sum(w.rock);
      sim.triggerEvent(type, cx, cy);
      if (type === 'bloom') expect(sum(w.R)).toBeGreaterThan(R0);
      if (type === 'toxic') expect(w.tox[ci]).toBeGreaterThan(0.85);
      if (type === 'depletion') expect(sum(w.R)).toBeLessThanOrEqual(R0 * 0.15 * (1 + 1e-5));
      if (type === 'obstacle' || type === 'fragmentation') expect(sum(w.rock)).toBeGreaterThan(rock0);
      expect(sim.interventions.some((e) => e.kind.startsWith('Event: '))).toBe(true);
      run(sim, 40);
      if (type === 'heatwave') expect(w.globalTempOff).toBeGreaterThan(bw.globalTempOff + 0.5);
      if (type === 'coldsnap') expect(w.globalTempOff).toBeLessThan(bw.globalTempOff - 0.5);
      if (type === 'drought') { expect(w.moistMul).toBeLessThan(bw.moistMul * 0.5); expect(w.waterLevel).toBeLessThan(bw.waterLevel - 0.1); }
      if (type === 'flood') expect(w.waterLevel).toBeGreaterThan(bw.waterLevel + 0.1);
      for (const o of sim.organisms) for (let k = 0; k < o.body.n; k++) {
        expect(Number.isFinite(o.body.x[k]) && Number.isFinite(o.body.y[k])).toBe(true);
      }
    }
  }, 120000);
});

describe('immigration floor', () => {
  it('adds one logged immigrant every 2 s while the population is below the floor, and none when it is off', () => {
    for (const floor of [10, 0]) {
      const st = small('immig'); st.immigration = floor;
      const sim = new Simulation(st);
      for (const o of sim.organisms.slice(3)) sim.kill(o, 'starvation', false);
      run(sim, 7);
      const logged = sim.timeline.filter((e) => e.label === 'Immigrant introduced').length;
      if (floor) {
        expect(logged).toBe(3);
        expect(sim.organisms.length).toBeLessThan(floor);
      } else {
        expect(logged).toBe(0);
      }
    }
  });
});

describe('save completeness', () => {
  // Any per-organism state that influences the next step must survive a save.
  // Per-step scratch buffers (recomputed before use) are exempt.
  const SCRATCH = new Set(['jrAx', 'jrAy', 'jrBx', 'jrBy', 'jK11', 'jK12', 'jK22', 'jInv', 'ext', 'bcx', 'bcy', 'bcr']);
  const fields = (o: any) => [[o, 'org'], [o.body, 'body'], [o.brain, 'brain']] as [any, string][];
  for (const [seed, plastic] of [['complete-a', false], ['complete-b', false], ['complete-c', false], ['complete-plastic', true]] as const) {
    it(`restores every numeric organism field (${seed}${plastic ? ', Hebbian plasticity on' : ''})`, () => {
      const st = small(seed); st.plasticity = plastic;
      const sim = new Simulation(st);
      run(sim, 12);
      const back = Simulation.deserialize(JSON.parse(JSON.stringify(sim.serialize())));
      const diffs: string[] = [];
      sim.organisms.forEach((o, k) => {
        const r = back.organisms[k] as any;
        fields(o).forEach(([obj, name], j) => {
          const other = fields(r)[j][0];
          for (const key of Object.keys(obj)) {
            if (SCRATCH.has(key)) continue;
            const a = obj[key], b = other[key];
            if (ArrayBuffer.isView(a)) { if (Array.from(a as any).some((v, i) => v !== (b as any)[i])) diffs.push(`${name}.${key}`); }
            else if (typeof a === 'number' && a !== b && !(Number.isNaN(a) && Number.isNaN(b))) diffs.push(`${name}.${key}`);
          }
        });
      });
      expect([...new Set(diffs)]).toEqual([]);
    }, 60000);
  }
});

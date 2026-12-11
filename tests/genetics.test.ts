import { describe, it, expect } from 'vitest';
import { Rng } from '../src/sim/rng';
import { ARCHITECTURES, randomGenome, SimpleIdSource, validateGenome, cloneGenome, serializeGenome, LIMITS, BIO_RANGES, requiredLabels, genomeMass } from '../src/sim/genome';
import { mutateGenome, crossover, geneticDistance, DEFAULT_MUTATION } from '../src/sim/mutation';

const ids = () => new SimpleIdSource();

describe('genome', () => {
  it('random genomes of every architecture are valid', () => {
    const rng = new Rng('g1');
    for (const arch of ARCHITECTURES) {
      for (let k = 0; k < 10; k++) {
        const g = randomGenome(arch, rng, ids());
        expect(validateGenome(g, rng, ids())).toEqual([]);
        expect(g.segments.length).toBeGreaterThan(0);
        expect(g.segments.length).toBeLessThanOrEqual(LIMITS.maxSegments);
      }
    }
  });

  it('the seeded RNG is deterministic and its state round-trips', () => {
    const a = new Rng('same'), b = new Rng('same');
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
    const st = a.getState();
    const x = [a.next(), a.next(), a.next()];
    a.setState(st);
    expect([a.next(), a.next(), a.next()]).toEqual(x);
  });

  it('brain labels always cover the body (one joint sensor and motor per non-root segment)', () => {
    const rng = new Rng('labels');
    const g = randomGenome('bilateral', rng, ids());
    const req = requiredLabels(g.segments);
    for (const l of req.inLabels) expect(g.brain.inLabels).toContain(l);
    for (const l of req.outLabels) expect(g.brain.outLabels).toContain(l);
  });

  it('serialization is lossless through JSON', () => {
    const g = randomGenome('radial', new Rng('ser'), ids());
    const back = JSON.parse(JSON.stringify(serializeGenome(g)));
    expect(back).toEqual(JSON.parse(JSON.stringify(serializeGenome(cloneGenome(g)))));
  });
});

describe('mutation and inheritance', () => {
  it('mutated offspring remain valid, bounded and keep the brain in sync with the body', () => {
    const rng = new Rng('mut');
    const src = ids();
    let g = randomGenome('vermiform', rng, src);
    for (let gen = 0; gen < 300; gen++) {
      g = mutateGenome(g, rng, src, { rate: 3, intensity: 2, structural: true });
      expect(validateGenome(g, rng, src)).toEqual([]);
      const req = requiredLabels(g.segments);
      for (const l of req.outLabels) expect(g.brain.outLabels).toContain(l);
      for (const s of g.segments) {
        expect(s.length).toBeGreaterThanOrEqual(LIMITS.length[0] - 1e-9);
        expect(s.length).toBeLessThanOrEqual(LIMITS.length[1] + 1e-9);
        expect(Number.isFinite(s.restAngle)).toBe(true);
      }
      for (const k of Object.keys(BIO_RANGES) as (keyof typeof BIO_RANGES)[]) {
        const [lo, hi] = BIO_RANGES[k];
        expect(g.bio[k]).toBeGreaterThanOrEqual(lo - 1e-9);
        expect(g.bio[k]).toBeLessThanOrEqual(hi + 1e-9);
      }
    }
  });

  it('mutation does not modify the parent genome', () => {
    const rng = new Rng('immut');
    const src = ids();
    const p = randomGenome('bilateral', rng, src);
    const snapshot = JSON.stringify(p);
    mutateGenome(p, rng, src, { rate: 4, intensity: 2, structural: true });
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('zero mutation rate produces an identical heritable genome', () => {
    const rng = new Rng('zero');
    const src = ids();
    const p = randomGenome('radial', rng, src);
    const c = mutateGenome(p, rng, src, { rate: 0, intensity: 1, structural: true });
    expect(c.segments).toEqual(p.segments);
    expect(c.bio).toEqual(p.bio);
    expect(geneticDistance(p, c)).toBeCloseTo(0, 6);
  });

  it('genetic distance is zero to self, symmetric, and grows with divergence', () => {
    const rng = new Rng('dist');
    const src = ids();
    const a = randomGenome('vermiform', rng, src);
    expect(geneticDistance(a, a)).toBeCloseTo(0, 6);
    let b = a, d1 = 0;
    for (let i = 0; i < 3; i++) b = mutateGenome(b, rng, src);
    d1 = geneticDistance(a, b);
    expect(geneticDistance(b, a)).toBeCloseTo(d1, 6);
    const other = randomGenome('radial', rng, src);
    expect(geneticDistance(a, other)).toBeGreaterThan(d1);
  });

  it('crossover yields a valid genome built from parental genes', () => {
    const rng = new Rng('xo');
    const src = ids();
    const a = randomGenome('bilateral', rng, src);
    const b = mutateGenome(mutateGenome(a, rng, src), rng, src);
    for (let i = 0; i < 20; i++) {
      const c = crossover(a, b, rng, src);
      expect(validateGenome(c, rng, src)).toEqual([]);
      const parentIds = new Set([...a.segments, ...b.segments].map((s) => s.id));
      for (const s of c.segments) expect(parentIds.has(s.id)).toBe(true);
    }
  });
});

describe('founders', () => {
  it('every body plan starts in the same size range, so no plan gets a size head start', () => {
    const rng = new Rng('founder-size'); const ids = new SimpleIdSource();
    const means: number[] = [];
    for (const a of ARCHITECTURES) {
      let sum = 0;
      for (let i = 0; i < 60; i++) {
        const m = genomeMass(randomGenome(a, rng, ids));
        expect(m).toBeGreaterThan(3.5);
        expect(m).toBeLessThan(9.5);
        sum += m;
      }
      means.push(sum / 60);
    }
    expect(Math.max(...means) / Math.min(...means)).toBeLessThan(1.15);
  });
});

describe('limb duplication', () => {
  it('copies a limb with new ids and homologous motor wiring, and stays valid', () => {
    const rng = new Rng('dup'); const ids = new SimpleIdSource();
    let found = 0;
    for (let trial = 0; trial < 4000 && found < 5; trial++) {
      const parent = randomGenome(ARCHITECTURES[trial % 4], rng, ids);
      const child = mutateGenome(parent, rng, ids, { ...DEFAULT_MUTATION, rate: 3 });
      const dup = child.mutations.find((m) => m.note?.startsWith('limb duplicated'));
      if (!dup) continue;
      found++;
      expect(child.segments.length).toBeGreaterThan(parent.segments.length - 1);
      expect(child.segments.length).toBeLessThanOrEqual(LIMITS.maxSegments);
      expect(new Set(child.segments.map((s) => s.id)).size).toBe(child.segments.length);
      const v = cloneGenome(child); validateGenome(v, rng, ids);
      expect(v.segments.length).toBe(child.segments.length);
      expect(child.brain.outLabels).toEqual(requiredLabels(child.segments).outLabels);
      // the copy's motor row equals the original's (negated for a mirror copy)
      const b = child.brain, H = b.hiddenIds.length;
      const row = (i: number) => b.wOut.slice(i * H, i * H + H);
      const ci = b.outLabels.indexOf('m' + dup.gene.slice(3));
      expect(ci).toBeGreaterThanOrEqual(0);
      const sign = dup.note!.includes('mirror') ? -1 : 1;
      const match = b.outLabels.some((_, j) => j !== ci && row(j).every((w, k) => w * sign === row(ci)[k]));
      expect(match).toBe(true);
    }
    expect(found).toBeGreaterThan(0);
  });
});

describe('json patches', () => {
  it('turn one value into another exactly, including added, removed and resized parts', async () => {
    const { diffJSON, applyPatch } = await import('../src/sim/patch');
    const a = { x: 1, arr: [1, 2, 3], o: { p: 0.1, q: 'a' }, list: [{ k: 1 }, { k: 2 }], gone: true };
    const b = { x: 1, arr: [1, 5], o: { p: 0.30000000000000004, q: 'a', r: null }, list: [{ k: 1 }, { k: 2 }, { k: 3, m: [1] }] };
    const ops = diffJSON(a, b);
    expect(applyPatch(a, ops)).toEqual(b);
    expect(a.arr).toEqual([1, 2, 3]); // base untouched
    expect(diffJSON(b, b)).toEqual([]);
  });
});

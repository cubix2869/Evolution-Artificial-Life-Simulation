import { describe, it, expect } from 'vitest';
import { Rng } from '../src/sim/rng';
import { Brain } from '../src/sim/brain';
import { randomGenome, SimpleIdSource } from '../src/sim/genome';

const make = (seed: string) => randomGenome('vermiform', new Rng(seed), new SimpleIdSource());

describe('neural controller', () => {
  it('stays bounded under extreme input', () => {
    const b = new Brain(make('n1').brain);
    for (let t = 0; t < 2000; t++) {
      for (let i = 0; i < b.NI; i++) b.input[i] = (t % 2 ? 1 : -1) * 1e6;
      b.step();
      for (const v of b.hidden) { expect(Number.isFinite(v)).toBe(true); expect(Math.abs(v)).toBeLessThanOrEqual(1); }
      for (const v of b.output) expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });

  it('is deterministic for identical genomes and inputs', () => {
    const g = make('n2').brain;
    const a = new Brain(g), b = new Brain(g);
    for (let t = 0; t < 200; t++) {
      a.setInput('energy', Math.sin(t * 0.1)); b.setInput('energy', Math.sin(t * 0.1));
      a.step(); b.step();
    }
    expect(Array.from(a.output)).toEqual(Array.from(b.output));
  });

  it('masked (disabled) connections contribute nothing', () => {
    const g = structuredClone(make('n3').brain);
    g.mIn = g.mIn.map(() => 0);
    g.mRec = g.mRec.map(() => 0);
    const b = new Brain(g);
    b.step();
    const base = Array.from(b.output);
    b.reset();
    for (let i = 0; i < b.NI; i++) b.input[i] = 1;
    b.step();
    expect(Array.from(b.output)).toEqual(base);
  });

  it('unknown labels are ignored safely', () => {
    const b = new Brain(make('n4').brain);
    expect(() => b.setInput('does-not-exist', 1)).not.toThrow();
    expect(b.out('does-not-exist')).toBe(0);
  });

  it('plasticity changes behaviour within a lifetime but stays bounded', () => {
    const g = make('n5').brain;
    const a = new Brain(g), b = new Brain(g);
    b.plasticity = 0.05;
    for (let t = 0; t < 500; t++) {
      for (const br of [a, b]) { br.setInput('energy', Math.sin(t * 0.3)); br.step(); }
    }
    for (const v of b.output) expect(Number.isFinite(v)).toBe(true);
    expect(Array.from(a.output)).not.toEqual(Array.from(b.output));
  });
});

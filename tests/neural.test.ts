import { describe, it, expect } from 'vitest';
import { Rng } from '../src/sim/rng';
import { Brain, PLASTICITY_RATE } from '../src/sim/brain';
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

  it('plastic weights stay anchored to the inherited ones, so a rhythmic controller keeps oscillating', () => {
    const g = make('n6').brain;
    const a = new Brain(g), b = new Brain(g);
    b.plasticity = PLASTICITY_RATE;
    const inherited = Float32Array.from(b.wIn);
    const outA: number[] = [], outB: number[] = [];
    for (let t = 0; t < 20000; t++) {
      for (const br of [a, b]) { br.setInput('oscA', Math.sin(t * 0.4)); br.setInput('oscB', Math.cos(t * 0.4)); br.setInput('energy', 0.8); br.step(); }
      if (t >= 19800) { outA.push(a.output[0]); outB.push(b.output[0]); }
    }
    for (let i = 0; i < inherited.length; i++) {
      if (inherited[i] === 0) expect(b.wIn[i]).toBe(0);
      else expect(Math.abs(b.wIn[i] - inherited[i])).toBeLessThanOrEqual(0.5 + 1e-6);
    }
    const range = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    // after 20,000 updates the plastic brain's output still swings about as much as the fixed one's
    expect(range(outB)).toBeGreaterThan(range(outA) * 0.5);
  });
});

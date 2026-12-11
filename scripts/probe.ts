
import { Body, PHYS } from '../src/sim/body';
import { Rng } from '../src/sim/rng';
import { SimpleIdSource, randomGenome } from '../src/sim/genome';
{
  for (const lag of [0.5, 1.0, 1.5]) for (const f of [0.5, 1, 2]) {
    const g = randomGenome('vermiform', new Rng(7), new SimpleIdSource());
    for (const s of g.segments) { s.strength = 0.8; s.stiffness = 0.8; s.range = 0.8; s.aniso = 30; }
    const b = new Body(g, 0, 0, 0);
    const c0 = { ...b.com({ x: 0, y: 0 }) };
    let t = 0, amp = 0;
    for (let k = 0; k < 600; k++) {
      for (let i = 1; i < b.n; i++) b.target[i] = 0.7 * Math.sin(2 * Math.PI * f * t - i * lag);
      b.step(PHYS.dt, 1); t += PHYS.dt;
      if (k > 300) amp = Math.max(amp, Math.abs(b.jointAngle(2)));
    }
    const c1 = b.com({ x: 0, y: 0 });
    console.log(lag, f, 'n', b.n, 'disp', Math.hypot(c1.x - c0.x, c1.y - c0.y).toFixed(2), 'amp', amp.toFixed(2), 'mass', b.totalMass.toFixed(2), 'maxT', b.maxT[2].toFixed(1));
  }
}

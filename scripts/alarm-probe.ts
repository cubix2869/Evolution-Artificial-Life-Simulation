import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
const s = getPreset('genesis' as any).build(); s.seed = process.argv[2] ?? 'probe-1';
const sim = new Simulation(s) as any;
const T = +(process.argv[3] ?? 900);
let aS = 0, aN = 0, nS = 0, nN = 0; const xs: number[] = [], ys: number[] = [];
const prevSpd = new Map<number, number>();
for (let sec = 1; sec <= T; sec++) {
  for (let k = 0; k < 60; k++) sim.step();
  if (sec < 300) continue;
  for (const o of sim.organisms) {
    const sig = Math.max(0, o.signal);
    if (sim.time - o.lastAttacked < 3) { aS += sig; aN++; } else { nS += sig; nN++; }
    const br = o.brain; const i = br.inIndex.get('scent'); const sc = i === undefined ? 0 : br.input[i];
    const spd = Math.hypot(o.body.vx[0], o.body.vy[0]);
    const p = prevSpd.get(o.id); if (p !== undefined && sc > 0.05) { xs.push(sc); ys.push(spd - p); }
    prevSpd.set(o.id, spd);
  }
  if (sec % 300 === 0) {
    const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
    console.log(`t=${sec} pop=${sim.organisms.length} signal(attacked<3s)=${(aS / Math.max(1, aN)).toFixed(3)} n=${aN} signal(other)=${(nS / nN).toFixed(3)} corr(scent, speed change)=${(sxy / Math.sqrt(sxx * syy)).toFixed(3)} n=${n}`);
    aS = aN = nS = nN = 0; xs.length = 0; ys.length = 0;
  }
}

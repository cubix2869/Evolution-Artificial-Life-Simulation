// Lowest population reached by a preset, and whether the immigration floor had to step in.
// Run long enough to include a winter (seasons last 1,200 s, winter at about 700–1,050 s).
// Usage: npx tsx scripts/min-pop.ts <preset> <seed> [seconds=1300]
import { Simulation } from '../src/sim/engine';
import { getPreset, PresetId } from '../src/sim/config';
const s = getPreset((process.argv[2] ?? 'genesis') as PresetId).build();
s.seed = process.argv[3] ?? 'probe-1';
const secs = +(process.argv[4] ?? 1300);
const sim = new Simulation(s);
let min = Infinity, tmin = 0;
for (let sec = 1; sec <= secs; sec++) {
  for (let k = 0; k < 60; k++) sim.step();
  if (sim.organisms.length < min) { min = sim.organisms.length; tmin = sec; }
}
const imm = sim.timeline.filter((e) => /immigra/i.test(JSON.stringify(e))).length;
console.log(`${process.argv[2] ?? 'genesis'} ${s.seed}: lowest ${min} at ${tmin} s, ${sim.organisms.length} at the end, ${imm} immigrants`);

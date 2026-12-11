import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
const s = getPreset('genesis').build(); s.seed='probe-1';
const sim = new Simulation(s);
for (let i=0;i<60*60;i++) sim.step();
console.log('pop', sim.organisms.length);
const t0=performance.now(); for (let i=0;i<600;i++) sim.step(); console.log('ms/step', (performance.now()-t0)/600);

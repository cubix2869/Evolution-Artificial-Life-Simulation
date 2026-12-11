import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
const s = getPreset('longwalk').build(); s.seed='probe-2'; s.lab.populationSize=60;
const sim = new Simulation(s);
for (let k = 0; k < 60*19; k++) sim.step();
const r = sim.organisms.map(o => ({a:o.genome.architecture, ...sim.labFitness(o)})).sort((a,b)=>b.dist-a.dist);
const byArch:any={}; for (const x of r) { (byArch[x.a] ??= []).push(x.dist); }
for (const k in byArch) { const v=byArch[k].sort((a:number,b:number)=>a-b); console.log(k, v.map((x:number)=>x.toFixed(0)).join(' ')); }
console.log('energy med', r.map(x=>x.energy).sort((a,b)=>a-b)[30].toFixed(0));

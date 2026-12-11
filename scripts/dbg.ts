import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
const s = getPreset('genesis').build(); s.seed='probe-1';
const sim = new Simulation(s);
for (let k = 0; k < 60*20; k++) sim.step();
const avg:any={basal:0,move:0,neural:0,sensor:0,stress:0,intake:0}; let feed=0, eff=0;
const nets:number[]=[];
for (const o of sim.organisms) { for (const k in avg) avg[k]+=(o.budget as any)[k]; feed+=o.feed; eff+=o.effort; const b=o.budget; nets.push(b.intake-b.basal-b.move-b.neural-b.sensor-b.stress); }
const n=sim.organisms.length; for (const k in avg) avg[k]=(avg[k]/n).toFixed(2);
nets.sort((a,b)=>a-b);
console.log(n, avg, 'feed', (feed/n).toFixed(2), 'eff', (eff/n).toFixed(2));
console.log('net pct', [0.1,0.25,0.5,0.75,0.9].map(q=>nets[Math.floor(q*n)].toFixed(2)).join(' '));

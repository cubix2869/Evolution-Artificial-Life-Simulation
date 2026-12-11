import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
const s = getPreset('genesis').build(); s.seed = process.argv[2] ?? 'probe-1'; s.sexual = process.argv[3] === 'sex';
const sim = new Simulation(s);
for (let sec=1; sec<=900; sec++){ for(let k=0;k<60;k++) sim.step();
  if (sec%150===0){ const h=sim.history; const L=h.t.length-1; const hud = sim.hud(1,1,0);
    const two = sim.organisms.filter(o=>o.genome.parentIds.length===2).length;
    console.log(`t=${sec} pop=${hud.population} sp=${hud.species} gen=${hud.maxGen} spd=${h.data.avgSpeed[L].toFixed(2)} biparental=${two}`);} }

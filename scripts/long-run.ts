import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
const s = getPreset((process.argv[2] ?? 'genesis') as any).build(); s.seed = process.argv[3] ?? 'long-1';
const sim = new Simulation(s);
const t0 = Date.now();
for (let sec=1; sec<=+(process.argv[4] ?? 3600); sec++){ for(let k=0;k<60;k++) sim.step();
  if (sec%300===0){ const O=sim.organisms; const hud=sim.hud(1,1,0); const carn=O.filter(o=>o.genome.bio.diet>0.5).length;
    const plans: Record<string,number> = {}; for (const o of O) plans[o.genome.architecture[0]]=(plans[o.genome.architecture[0]]??0)+1;
    const segs = O.reduce((a,o)=>a+o.genome.segments.length,0)/O.length;
    const mem = process.memoryUsage().heapUsed/1e6;
    const save = JSON.stringify(sim.serialize()).length/1e6;
    console.log(`t=${sec} pop=${hud.population} sp=${hud.species} gen=${hud.maxGen} carn=${carn} plans=${JSON.stringify(plans)} segs=${segs.toFixed(1)} spd=${sim.history.data.avgSpeed.at(-1)?.toFixed(2)} innov=${sim.innovations.length} anc=${sim.ancestry.records.size} heap=${mem.toFixed(0)}MB save=${save.toFixed(1)}MB wall=${((Date.now()-t0)/1000).toFixed(0)}s`); } }

import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
import { geneticDistance } from '../src/sim/mutation';
const s = getPreset('genesis').build(); s.seed='probe-1';
const sim = new Simulation(s);
for (let sec=1; sec<=1800; sec++){ for(let k=0;k<60;k++) sim.step();
 if (sec%300===0){
  const ds = sim.organisms.map(o=>geneticDistance(o.genome, sim.species.byId.get(o.speciesId)!.representative)).sort((a,b)=>a-b);
  const q=(p:number)=>ds[Math.floor(p*(ds.length-1))]?.toFixed(3);
  const alive = sim.species.living().map(x=>`${x.name}:${x.population}`).join(' ');
  console.log(`t=${sec} n=${ds.length} dist-to-rep p50=${q(.5)} p90=${q(.9)} max=${q(1)} | ${alive} | created=${sim.species.list.length}`);
 }}

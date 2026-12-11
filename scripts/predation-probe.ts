import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
import { ENERGY } from '../src/sim/organism';
if (process.env.BITE) (ENERGY as any).biteRate *= +process.env.BITE;
const s = getPreset((process.argv[3] ?? 'genesis') as any).build(); s.seed = process.argv[2] ?? 'probe-1';
const sim = new Simulation(s);
for (let sec=1; sec<=900; sec++){ for(let k=0;k<60;k++) sim.step();
  if (sec%150===0){ const hud = sim.hud(1,1,0); const L = sim.ledger;
    const carn = sim.organisms.filter(o=>o.genome.bio.diet>0.5).length; const diet = sim.organisms.reduce((a,o)=>a+o.genome.bio.diet,0)/sim.organisms.length;
    console.log(`t=${sec} pop=${hud.population} sp=${hud.species} diet=${diet.toFixed(2)} carn>0.5=${carn} predGain%=${(L.predationGain/(L.plantEaten+L.meatEaten+L.predationGain)*100).toFixed(2)} dP=${sim.history.data.dPredation.slice(-150).reduce((a,b)=>a+b,0)}`);} }

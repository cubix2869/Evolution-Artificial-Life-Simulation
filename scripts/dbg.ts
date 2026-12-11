import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
const s = getPreset('genesis').build(); s.seed='probe-1';
const sim = new Simulation(s);
for (let k = 0; k < 120; k++) sim.step();
let feed=0, pos=0, R=0, K=0, E=0;
for (const o of sim.organisms) { feed+=o.feed; if(o.feed>0)pos++; const m=o.mouth(); R+=sim.world.R[sim.world.idx(m.x,m.y)]; K+=sim.world.K[sim.world.idx(m.x,m.y)]; E+=o.energy/o.Emax; }
const n=sim.organisms.length;
console.log({n, feed:feed/n, pos:pos/n, R:R/n, K:K/n, E:E/n});
const o=sim.organisms[0]; console.log(o.budget, o.basalRate, o.upkeepRate, o.Emax, o.mass, o.brain.activeConnections);
let meanK=0; for (let i=0;i<sim.world.K.length;i++) meanK+=sim.world.K[i]; console.log('meanK', meanK/sim.world.K.length);

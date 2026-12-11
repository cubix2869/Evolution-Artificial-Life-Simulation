import { Simulation } from '../src/sim/engine';
import { getPreset, PresetId } from '../src/sim/config';
const id = (process.argv[2] ?? 'genesis') as PresetId;
const secs = +(process.argv[3] ?? 300);
const s = getPreset(id).build();
s.seed = 'probe-1';
if (process.env.DEV) s.development = true;
const sim = new Simulation(s);
const t0 = Date.now();
for (let sec = 1; sec <= secs; sec++) {
  for (let k = 0; k < 60; k++) sim.step();
  if (sec % 30 === 0) {
    const h = sim.history; const L = h.t.length - 1;
    const d = (k: string) => h.data[k][L]?.toFixed(2);
    const hud = sim.hud(1, 1, 0);
    console.log(`t=${sec} pop=${hud.population} sp=${hud.species} gen=${hud.maxGen} E=${(hud.energyAvg*100).toFixed(0)}% spd=${d('avgSpeed')} plant=${(hud.plant/1000).toFixed(1)}k  dS=${d('dStarvation')} dSt=${d('dStress')} dT=${d('dToxicity')} dP=${d('dPredation')} dA=${d('dAge')} phys=${sim.physMs.toFixed(2)} neur=${sim.neuralMs.toFixed(2)}`);
  }
}
console.log('wall', (Date.now() - t0) / 1000, 's for', secs, 'sim s');
console.log('ledger', JSON.stringify(sim.ledger, (k, v) => typeof v === 'number' ? Math.round(v) : v));

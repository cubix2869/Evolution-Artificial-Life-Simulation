import { Simulation } from '../src/sim/engine';
import { getPreset } from '../src/sim/config';
const s = getPreset('genesis').build(); s.seed = process.argv[2] ?? 'probe-1';
const sim = new Simulation(s);
for (let sec=1; sec<=900; sec++){ for(let k=0;k<60;k++) sim.step();
  if (sec%150===0){ const O = sim.organisms;
    const emit = O.filter(o=>o.signal>0.05); const frac = emit.length/O.length;
    const meanSig = O.reduce((a,o)=>a+Math.max(0,o.signal),0)/O.length;
    // does emission depend on state? compare energy of emitters vs non
    const avgE = (a: typeof O) => a.length ? a.reduce((x,o)=>x+o.energy/o.Emax,0)/a.length : NaN;
    const non = O.filter(o=>o.signal<=0.05);
    // scent input usage: fraction with enabled scent input weights
    let scentUse = 0; for (const o of O) { const b = o.genome.brain; const i = b.inLabels.indexOf('scent'); const H = b.hiddenIds.length, NI = b.inLabels.length; let w = 0; for (let h=0;h<H;h++) if (b.mIn[h*NI+i]) w += Math.abs(b.wIn[h*NI+i]); scentUse += w; }
    console.log(`t=${sec} n=${O.length} emitFrac=${frac.toFixed(2)} meanSig=${meanSig.toFixed(3)} E(emit)=${avgE(emit).toFixed(2)} E(non)=${avgE(non).toFixed(2)} scentW=${(scentUse/O.length).toFixed(2)} signalEnergy=${Math.round(sim.ledger.upkeep)}`); } }

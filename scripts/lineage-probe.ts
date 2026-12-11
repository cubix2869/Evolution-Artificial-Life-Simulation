// Counts how many founder lineages (and body plans) are still alive over time.
// Usage: npx tsx scripts/lineage-probe.ts [preset] [seconds] [seed]
import { Simulation } from '../src/sim/engine';
import { getPreset, PresetId } from '../src/sim/config';
const s = getPreset((process.argv[2] ?? 'genesis') as PresetId).build();
const secs = +(process.argv[3] ?? 900);
s.seed = process.argv[4] ?? 'probe-1';
const sim = new Simulation(s);
const root = (id: number) => { const l = sim.ancestry.lineage(id); return l[l.length - 1]?.id ?? id; };
for (let sec = 1; sec <= secs; sec++) {
  for (let k = 0; k < 60; k++) sim.step();
  if (sec % 150 === 0) {
    const by = new Map<number, number>(); const arch = new Map<string, number>();
    for (const o of sim.organisms) {
      const r = root(o.id); by.set(r, (by.get(r) ?? 0) + 1);
      const a = o.genome.architecture; arch.set(a, (arch.get(a) ?? 0) + 1);
    }
    const top = [...by.values()].sort((a, b) => b - a);
    console.log(`t=${sec} n=${sim.organisms.length} founders=${by.size} top=${top.slice(0, 5).join(',')} share1=${(top[0] / sim.organisms.length * 100).toFixed(0)}% plans=${[...arch].map(([a, n]) => a + ':' + n).join(' ')} species=${sim.species.living().length}`);
  }
}

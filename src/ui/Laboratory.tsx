import { useEffect, useState } from 'react';
import { client } from '../client';
import { useStore } from '../store';
import { setSetting, saveExperiment, loadExperimentFromSave, loadExperimentState, newExperiment } from '../actions';
import { startBranch } from '../branch';
import { deleteSave, downloadText, listSaves, pickFile, putSpecimen, SaveMeta, putSave } from '../persistence/db';
import { EVENT_INFO, EventType } from '../sim/world';
import { PRESETS, PresetId, SimSettings, getPreset } from '../sim/config';
import { ARCHITECTURES, Architecture, Genome } from '../sim/genome';
import type { TimelineEntry } from '../sim/protocol';
import { Icon } from './icons';
import { view } from './WorldView';
import { fmtTime } from './Shell';

function Slider({ label, value, min, max, step, onChange, fmt, tip }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string; tip?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <div className="field" title={tip}>
      <span className="k">{label}</span>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => setV(+e.target.value)} onPointerUp={() => onChange(v)} onKeyUp={() => onChange(v)} />
      <span className="v">{fmt ? fmt(v) : v}</span>
    </div>
  );
}

export function LaboratoryPanel() {
  const s = useStore((st) => st.settings);
  const hud = useStore((st) => st.hud);
  const toast = useStore((st) => st.toast);
  const [tab, setTab] = useState<'conditions' | 'events' | 'timeline' | 'saves' | 'trial'>(hud?.mode === 'lab' ? 'trial' : 'conditions');
  if (!s) return null;
  return (
    <div>
      <div className="seg" style={{ marginBottom: 14 }}>
        {hud?.mode === 'lab' && <button className={tab === 'trial' ? 'on' : ''} onClick={() => setTab('trial')}>Trial</button>}
        <button className={tab === 'conditions' ? 'on' : ''} onClick={() => setTab('conditions')}>Conditions</button>
        <button className={tab === 'events' ? 'on' : ''} onClick={() => setTab('events')}>Events</button>
        <button className={tab === 'timeline' ? 'on' : ''} onClick={() => setTab('timeline')}>Timeline</button>
        <button className={tab === 'saves' ? 'on' : ''} onClick={() => setTab('saves')}>Save & export</button>
      </div>
      {tab === 'conditions' && (
        <div>
          <div className="note" style={{ marginBottom: 10 }}>Changes apply live and are recorded in the intervention log. Seed <span className="mono">{s.seed}</span>.</div>
          <div className="label" style={{ margin: '12px 0 4px' }}>Evolution</div>
          <Slider label="Mutation rate" value={s.mutation.rate} min={0} max={3} step={0.05} onChange={(v) => setSetting('mutation.rate', v)} fmt={(v) => v.toFixed(2) + '×'} tip="How many genes change per birth" />
          <Slider label="Mutation intensity" value={s.mutation.intensity} min={0} max={3} step={0.05} onChange={(v) => setSetting('mutation.intensity', v)} fmt={(v) => v.toFixed(2) + '×'} tip="How large each change is" />
          <label className="check"><input type="checkbox" checked={s.mutation.structural} onChange={(e) => setSetting('mutation.structural', e.target.checked)} />Structural mutations (segments, neurons, connections)</label><br />
          <label className="check"><input type="checkbox" checked={s.sexual} onChange={(e) => setSetting('sexual', e.target.checked)} />Sexual reproduction (gene-aligned crossover with a nearby mate of the same cluster)</label><br />
          <label className="check"><input type="checkbox" checked={s.plasticity} onChange={(e) => setSetting('plasticity', e.target.checked)} />Lifetime Hebbian plasticity (not inherited)</label>
          <label className="check"><input type="checkbox" checked={!!s.development} onChange={(e) => setSetting('development', e.target.checked)} />Developmental growth (offspring born small with limb buds and grow to adult; birth size evolves)</label>
          <label className="check"><input type="checkbox" checked={s.feathering !== false} onChange={(e) => setSetting('feathering', e.target.checked)} />Limb feathering (limbs slip edge-on through the medium on the return stroke, so rowing works; off, only undulation swims well)</label>
          <label className="check"><input type="checkbox" checked={!!s.cpg} onChange={(e) => setSetting('cpg', e.target.checked)} />Rhythmic motor control (each joint follows a built-in oscillation and the brain sets how strongly each one strokes)</label>
          <label className="check"><input type="checkbox" checked={!!s.odour} onChange={(e) => setSetting('odour', e.target.checked)} />Diffusing odour (smell picks up food from about 100 units away instead of only underfoot)</label>
          <Slider label="Cluster threshold" value={s.speciesThreshold} min={0.15} max={1} step={0.01} onChange={(v) => setSetting('speciesThreshold', v)} fmt={(v) => v.toFixed(2)} tip="Genetic distance below which organisms share a cluster" />
          <div className="label" style={{ margin: '16px 0 4px' }}>Ecology</div>
          <label className="check"><input type="checkbox" checked={s.predation} onChange={(e) => setSetting('predation', e.target.checked)} />Predation (prey at the mouth + feeding + carnivory)</label>
          <Slider label="Plant abundance" value={s.world.abundance} min={0.1} max={3} step={0.05} onChange={(v) => setSetting('world.abundance', v)} fmt={(v) => v.toFixed(2)} />
          <Slider label="Regeneration rate" value={s.world.regen} min={0.002} max={0.12} step={0.002} onChange={(v) => setSetting('world.regen', v)} fmt={(v) => v.toFixed(3)} tip="Logistic r (per second)" />
          <Slider label="Season amplitude" value={s.world.seasonAmplitude} min={0} max={0.8} step={0.01} onChange={(v) => setSetting('world.seasonAmplitude', v)} fmt={(v) => v.toFixed(2)} />
          <Slider label="Climate drift" value={s.world.climateDrift ?? 0} min={0} max={1} step={0.05} onChange={(v) => setSetting('world.climateDrift', v)} fmt={(v) => (v ? v.toFixed(2) : 'off')} tip="Slow warming and cooling cycles (40 and 97 minutes) and recurring dry eras (55 minutes), so the environment keeps changing over long runs" />
          <label className="check"><input type="checkbox" checked={s.world.dayNight} onChange={(e) => setSetting('world.dayNight', e.target.checked)} />Day / night cycle</label><br />
          <label className="check"><input type="checkbox" checked={s.world.seasons} onChange={(e) => setSetting('world.seasons', e.target.checked)} />Seasons</label>
          <div className="label" style={{ margin: '16px 0 4px' }}>Computational limits</div>
          <Slider label="Population ceiling" value={s.populationCap} min={20} max={800} step={10} onChange={(v) => setSetting('populationCap', v)} tip="Reproduction is delayed at the ceiling. This is a performance limit, not natural selection." />
          <Slider label="Immigration floor" value={s.immigration} min={0} max={60} step={1} onChange={(v) => setSetting('immigration', v)} tip="If population falls below this, random immigrants are introduced (experimental rule, logged)." />
          <div className="note">The ceiling and immigration floor are experimental rules for keeping the simulation running, not biological mechanisms. Both are logged when they act.</div>
        </div>
      )}
      {tab === 'events' && <Events />}
      {tab === 'timeline' && <Timeline />}
      {tab === 'saves' && <Saves toast={toast} />}
      {tab === 'trial' && <Trial />}
    </div>
  );
}

function Events() {
  const toast = useStore((s) => s.toast);
  return (
    <div>
      <div className="note" style={{ marginBottom: 10 }}>Global events apply to the whole world; local events apply at the centre of the current view (or use the event tool to place them precisely).</div>
      <div className="presets">
        {(Object.keys(EVENT_INFO) as EventType[]).map((k) => (
          <button key={k} className="preset" onClick={() => { client().send({ type: 'event', event: k, x: view.cam.x, y: view.cam.y, radius: 160 }); toast(`${EVENT_INFO[k].label} triggered`); }}>
            <div className="n">{EVENT_INFO[k].label.toUpperCase()}</div>
            <div className="p">{EVENT_INFO[k].description}{EVENT_INFO[k].duration ? ` ${EVENT_INFO[k].duration}s.` : ''}{EVENT_INFO[k].local ? ' Local.' : ''}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function Timeline() {
  const [d, setD] = useState<{ timeline: TimelineEntry[]; interventions: { t: number; kind: string; detail: string }[] } | null>(null);
  const [filter, setFilter] = useState<'all' | 'intervention' | 'natural'>('all');
  const [moments, setMoments] = useState<{ id: number; t: number; label: string; kind: string }[]>([]);
  const s = useStore((st) => st.settings);
  const toast = useStore((st) => st.toast);
  const revisit = async (m: { id: number; t: number; label: string }) => {
    try {
      await saveExperiment(`${s?.name ?? 'Experiment'} · before revisiting`, false);
      const state = await client().request<Record<string, unknown> | null>({ type: 'moment', id: m.id });
      if (!state || (state as { error?: string }).error) throw new Error('snapshot unavailable');
      loadExperimentState(state);
      toast(`Revisiting ${fmtTime(m.t)}: ${m.label}. Your experiment was saved first ("before revisiting").`);
    } catch (e) { toast(`Could not revisit: ${(e as Error).message}`, 'error'); }
  };
  useEffect(() => {
    const pull = () => {
      client().request<typeof d>({ type: 'request', what: 'timeline' }).then(setD);
      client().request<typeof moments>({ type: 'request', what: 'moments' }).then((m) => setMoments(m ?? []));
    };
    pull();
    const t = setInterval(pull, 2500);
    return () => clearInterval(t);
  }, []);
  if (!d) return null;
  const items = d.timeline.slice().reverse().filter((e) => filter === 'all' || (filter === 'intervention' ? e.kind === 'intervention' : e.kind !== 'intervention'));
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
        <div className="seg">{(['all', 'intervention', 'natural'] as const).map((f) => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{{ all: 'All', intervention: 'Manual interventions', natural: 'Natural & scheduled' }[f]}</button>)}</div>
        <span style={{ flex: 1 }} />
        <button className="chip" onClick={() => downloadText(`${s?.name ?? 'experiment'}-interventions.json`, JSON.stringify({ seed: s?.seed, settings: s, interventions: d.interventions }, null, 1))}>{Icon.download}Export intervention log</button>
      </div>
      {moments.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3><span>Moments you can revisit</span><span className="mono muted">{moments.length}</span></h3>
          <div className="note" style={{ marginBottom: 8 }}>Snapshots taken automatically at significant events (kept for this session). Revisiting restores the exact state at that moment; your current experiment is saved first.</div>
          <div className="list">
            {moments.slice().reverse().map((m) => (
              <div className="item" key={m.id} style={{ gridTemplateColumns: 'auto 1fr auto' }}>
                <span className="t">{fmtTime(m.t)}</span>
                <span>{m.label}</span>
                <button className="chip" onClick={() => revisit(m)}>Revisit</button>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="list">
        {items.slice(0, 300).map((e, i) => (
          <div className="item" key={i}>
            <span className="t">{fmtTime(e.t)}</span>
            <span>{e.label}{e.detail ? <span className="dim"> · {e.detail}</span> : null}</span>
            <span className={`tag ${e.kind === 'intervention' ? 'manual' : e.kind === 'event' ? 'event' : e.kind === 'species' ? 'species' : ''}`}>{e.kind}</span>
          </div>
        ))}
        {!items.length && <div className="note">Nothing recorded yet.</div>}
      </div>
    </div>
  );
}

function Saves({ toast }: { toast: (t: string, k?: 'info' | 'warn' | 'error') => void }) {
  const [saves, setSaves] = useState<SaveMeta[]>([]);
  const [name, setName] = useState(useStore.getState().settings?.name ?? '');
  const refresh = () => listSaves().then(setSaves);
  useEffect(() => { refresh(); }, []);
  const s = useStore((st) => st.settings);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Save name" style={{ flex: 1 }} />
        <button className="btn primary" onClick={() => saveExperiment(name || undefined).then(() => { toast('Experiment saved'); refresh(); }).catch((e) => toast(e.message, 'error'))}>Save</button>
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button className="btn" onClick={async () => { const st = await client().request<Record<string, unknown>>({ type: 'request', what: 'save' }); downloadText(`${s?.name ?? 'experiment'}-t${Math.round(st.time as number)}.evolution.json`, JSON.stringify(st)); }}>{Icon.download}Export experiment</button>
        <button className="btn" onClick={async () => { const txt = await pickFile('.json'); if (!txt) return; try { const parsed = JSON.parse(txt); if (parsed.format === 'evolution-genome') { await putSpecimen({ id: `import-${Date.now()}`, name: 'Imported genome', savedAt: Date.now(), source: 'file', genome: parsed.genome }); toast('Genome imported into the hall of specimens'); return; } loadExperimentState(parsed); toast('Experiment imported'); } catch (e) { toast(`Import failed: ${(e as Error).message}`, 'error'); } }}>{Icon.upload}Import file</button>
        <button className="btn" onClick={() => s && downloadText(`${s.name}-config.json`, JSON.stringify(s, null, 2))}>{Icon.download}Configuration JSON</button>
        <button className="btn tip up" data-tip="Saves the current state and keeps running it unchanged in the background (branch A) while you continue in an identical copy (branch B). Change one parameter, then compare both live in Observation." onClick={async () => {
          const st = await client().request<Record<string, unknown> & { settings: SimSettings }>({ type: 'request', what: 'save' });
          const baseName = st.settings.name;
          await putSave(st, `${baseName} · branch A`, false);
          const a = JSON.parse(JSON.stringify(st));
          st.settings.name = `${baseName} · branch B`;
          loadExperimentState(st);
          startBranch(a, `${baseName} · branch A`);
          toast('Forked. Branch A keeps running unchanged in the background; you are now in branch B. Change a parameter, then compare both in Observation.');
          refresh();
        }}>Fork (counterfactual)</button>
      </div>
      <div className="label" style={{ marginBottom: 6 }}>Stored experiments (max 12, oldest autosaves evicted first)</div>
      <div className="list">
        {saves.map((m) => (
          <div className="item" key={m.id} style={{ gridTemplateColumns: '1fr auto auto' }}>
            <span>{m.name} <span className="dim mono" style={{ fontSize: 11 }}>· t={fmtTime(m.simTime)} · pop {m.population} · {(m.bytes / 1e6).toFixed(1)} MB</span><br /><span className="muted" style={{ fontSize: 11 }}>{m.auto ? 'Autosave' : 'Saved'} {new Date(m.savedAt).toLocaleString()}</span></span>
            <button className="chip" onClick={() => loadExperimentFromSave(m.id).then(() => toast(`Loaded ${m.name}`)).catch((e) => toast(e.message, 'error'))}>Load</button>
            <button className="chip" onClick={() => deleteSave(m.id).then(refresh)}>Delete</button>
          </div>
        ))}
        {!saves.length && <div className="note">No stored experiments. An autosave is written every 90 seconds while the simulation runs.</div>}
      </div>
    </div>
  );
}

function Trial() {
  const s = useStore((st) => st.settings)!;
  const toast = useStore((st) => st.toast);
  const [lab, setLab] = useState<{ bestEver: { fitness: number; genome: Genome | null; generation: number }; generation: number } | null>(null);
  useEffect(() => {
    const pull = () => client().request<typeof lab>({ type: 'request', what: 'lab' }).then(setLab);
    pull();
    const t = setInterval(pull, 2000);
    return () => clearInterval(t);
  }, []);
  const best = lab?.bestEver;
  return (
    <div>
      <div className="note" style={{ marginBottom: 10 }}>Controlled evolution: {s.lab.populationSize} individuals are evaluated in isolation (no collisions, no starvation) for {s.lab.evalTime}s each generation. Displacement is measured at the centre of mass, so spinning in place earns nothing.</div>
      <div className="field"><span className="k">Objective</span>
        <select value={s.lab.objective} onChange={(e) => setSetting('lab.objective', e.target.value)} style={{ gridColumn: '2 / 4' }}>
          <option value="distance">Travel as far as possible (displacement − energy − spin)</option>
          <option value="efficiency">Distance per unit energy</option>
          <option value="target">Reach a resource (chemotaxis)</option>
        </select>
      </div>
      {s.lab.objective === 'target' && <div className="note" style={{ marginBottom: 10 }}>Chemotaxis assay: the resource sits in a cone of food that can be smelt from every start. Each genome swims twice from the same spot, 300 units away, facing opposite ways round the resource, and is scored on the average, so only movement guided by the senses pays off.</div>}
      <Slider label="Evaluation time" value={s.lab.evalTime} min={5} max={60} step={1} onChange={(v) => setSetting('lab.evalTime', v)} fmt={(v) => v + 's'} />
      <Slider label="Energy penalty" value={s.lab.energyPenalty} min={0} max={0.2} step={0.005} onChange={(v) => setSetting('lab.energyPenalty', v)} fmt={(v) => v.toFixed(3)} />
      <Slider label="Spin penalty" value={s.lab.spinPenalty} min={0} max={3} step={0.05} onChange={(v) => setSetting('lab.spinPenalty', v)} fmt={(v) => v.toFixed(2)} />
      <Slider label="Elitism" value={s.lab.elitism} min={0} max={10} step={1} onChange={(v) => setSetting('lab.elitism', v)} />
      <Slider label="Tournament size" value={s.lab.tournament} min={2} max={8} step={1} onChange={(v) => setSetting('lab.tournament', v)} />
      <label className="check"><input type="checkbox" checked={s.lab.crossover} onChange={(e) => setSetting('lab.crossover', e.target.checked)} />Crossover (compatible genes only)</label>
      <div className="card" style={{ marginTop: 14 }}>
        <h3><span>Best organism so far</span><span className="mono">{best && isFinite(best.fitness) ? `${best.fitness.toFixed(1)} @ gen ${best.generation}` : '—'}</span></h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" disabled={!best?.genome} onClick={() => best?.genome && putSpecimen({ id: `lab-${Date.now()}`, name: `Lab best · gen ${best.generation} · fitness ${best.fitness.toFixed(1)}`, savedAt: Date.now(), source: `${s.name} (${s.lab.objective})`, genome: best.genome }).then(() => toast('Saved to the hall of specimens'))}>Save to specimens</button>
          <button className="btn primary" disabled={!best?.genome} onClick={() => {
            if (!best?.genome) return;
            const g = best.genome;
            const eco = getPreset('genesis').build();
            eco.initialPopulation = 80;
            eco.name = 'Genesis · lab release';
            newExperiment(eco);
            const c = client();
            const prev = c.onReady;
            c.onReady = (st) => { prev?.(st); c.onReady = prev; setTimeout(() => c.send({ type: 'spawn', kind: 'genome', x: eco.world.width / 2, y: eco.world.height / 2, genome: g, count: 16, label: 'laboratory organisms' }), 50); };
            toast('New ecosystem started with 16 copies of the laboratory organism');
          }}>Release into new ecosystem</button>
        </div>
        <div className="note" style={{ marginTop: 8 }}>Benchmark performance does not imply ecological success: a fast mover may still starve in a resource-scarce world.</div>
      </div>
    </div>
  );
}

export function ExperimentPanel() {
  const [preset, setPreset] = useState<PresetId>((localStorage.getItem('evolution.lastPreset') as PresetId) || 'genesis');
  const [cfg, setCfg] = useState<SimSettings>(() => getPreset(preset).build());
  const pick = (id: PresetId) => { setPreset(id); setCfg(getPreset(id).build()); };
  const up = (patch: (c: SimSettings) => void) => { const c = JSON.parse(JSON.stringify(cfg)); patch(c); setCfg(c); };
  return (
    <div>
      <div className="presets" style={{ marginBottom: 16 }}>
        {PRESETS.map((p) => (
          <button key={p.id} className={`preset ${preset === p.id ? 'on' : ''}`} onClick={() => pick(p.id)}>
            <div className="n">{p.name}</div>
            <div className="p">{p.purpose}</div>
          </button>
        ))}
      </div>
      <div className="field"><span className="k">Name</span><input type="text" value={cfg.name} onChange={(e) => up((c) => { c.name = e.target.value; })} style={{ gridColumn: '2 / 4' }} /></div>
      <div className="field"><span className="k">Seed</span><input type="text" className="mono" value={cfg.seed} onChange={(e) => up((c) => { c.seed = e.target.value; })} style={{ gridColumn: '2 / 4' }} /></div>
      <div className="field"><span className="k">{cfg.mode === 'lab' ? 'Trial population' : 'Initial population'}</span><input type="range" min={0} max={cfg.mode === 'lab' ? 80 : 300} step={cfg.mode === 'lab' ? 2 : 10} value={cfg.mode === 'lab' ? cfg.lab.populationSize : cfg.initialPopulation} onChange={(e) => up((c) => { if (c.mode === 'lab') c.lab.populationSize = +e.target.value; else c.initialPopulation = +e.target.value; })} /><span className="v">{cfg.mode === 'lab' ? cfg.lab.populationSize : cfg.initialPopulation}</span></div>
      {cfg.mode !== 'lab' && <div className="field"><span className="k">Population ceiling</span><input type="range" min={40} max={800} step={20} value={cfg.populationCap} onChange={(e) => up((c) => { c.populationCap = +e.target.value; })} /><span className="v">{cfg.populationCap}</span></div>}
      <div className="field"><span className="k">Mutation rate</span><input type="range" min={0} max={3} step={0.05} value={cfg.mutation.rate} onChange={(e) => up((c) => { c.mutation.rate = +e.target.value; })} /><span className="v">{cfg.mutation.rate.toFixed(2)}×</span></div>
      <div className="field"><span className="k">Mutation intensity</span><input type="range" min={0} max={3} step={0.05} value={cfg.mutation.intensity} onChange={(e) => up((c) => { c.mutation.intensity = +e.target.value; })} /><span className="v">{cfg.mutation.intensity.toFixed(2)}×</span></div>
      <div className="field"><span className="k">Body plans</span>
        <span style={{ gridColumn: '2 / 4', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {ARCHITECTURES.map((a) => <label key={a} className="check"><input type="checkbox" checked={cfg.architectures.includes(a)} onChange={(e) => up((c) => { c.architectures = e.target.checked ? [...c.architectures, a] : c.architectures.filter((x: Architecture) => x !== a); })} />{a}</label>)}
        </span>
      </div>
      {cfg.mode !== 'lab' && <div className="field"><span className="k">Rules</span>
        <span style={{ gridColumn: '2 / 4', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <label className="check"><input type="checkbox" checked={cfg.predation} onChange={(e) => up((c) => { c.predation = e.target.checked; })} />Predation</label>
          <label className="check"><input type="checkbox" checked={cfg.sexual} onChange={(e) => up((c) => { c.sexual = e.target.checked; })} />Sexual reproduction</label>
          <label className="check"><input type="checkbox" checked={!!cfg.development} onChange={(e) => up((c) => { c.development = e.target.checked; })} />Developmental growth</label>
          <label className="check"><input type="checkbox" checked={cfg.feathering !== false} onChange={(e) => up((c) => { c.feathering = e.target.checked; })} />Limb feathering</label>
          <label className="check"><input type="checkbox" checked={!!cfg.cpg} onChange={(e) => up((c) => { c.cpg = e.target.checked; })} />Rhythmic motor control</label>
          <label className="check"><input type="checkbox" checked={!!cfg.odour} onChange={(e) => up((c) => { c.odour = e.target.checked; })} />Diffusing odour</label>
        </span>
      </div>}
      <div style={{ marginTop: 18, display: 'flex', gap: 8 }}>
        <button className="btn primary" disabled={!cfg.architectures.length} onClick={() => newExperiment(cfg)}>Begin experiment</button>
        <button className="btn" onClick={() => up((c) => { c.seed = `${preset}-${Math.floor(Math.random() * 1e6).toString(36)}`; })}>New seed</button>
      </div>
      <div className="note" style={{ marginTop: 10 }}>The same seed, settings and intervention history reproduce an experiment as closely as practical on the same browser. Exact cross-device reproducibility is not guaranteed (floating-point maths may differ between engines).</div>
    </div>
  );
}

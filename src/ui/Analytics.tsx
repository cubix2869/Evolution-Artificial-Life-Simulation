import { useEffect, useMemo, useState } from 'react';
import { client } from '../client';
import { useStore } from '../store';
import { Chart, Series, Annotation } from './Chart';
import { SERIES_INFO, SeriesKey } from '../sim/history';
import type { TimelineEntry } from '../sim/protocol';
import type { SpeciesRecord } from '../sim/species';
import { downloadText, listSaves, loadSave, SaveMeta } from '../persistence/db';
import { Icon } from './icons';

interface HistData { history: { t: number[]; data: Record<string, number[]>; species: Record<number, number>[]; interval: number }; timeline: TimelineEntry[]; species: SpeciesRecord[] }

const GROUPS: Record<string, { keys: SeriesKey[]; colors: string[] }[]> = {
  Population: [
    { keys: ['population'], colors: ['#8BB8AE'] },
    { keys: ['births', 'deaths'], colors: ['#C8DD76', '#C96A72'] },
    { keys: ['species'], colors: ['#AAA0EE'] },
    { keys: ['avgEnergy'], colors: ['#C8DD76'] },
    { keys: ['avgAge'], colors: ['#8D969F'] },
    { keys: ['maxGen'], colors: ['#E4E8ED'] },
  ],
  Physical: [
    { keys: ['avgSpeed'], colors: ['#8BB8AE'] },
    { keys: ['efficiency'], colors: ['#D7A568'] },
    { keys: ['avgMass'], colors: ['#E4E8ED'] },
    { keys: ['avgSegments'], colors: ['#8D969F'] },
    { keys: ['avgEffort'], colors: ['#AAA0EE'] },
    { keys: ['avgBirthSize'], colors: ['#8BB8AE'] },
  ],
  Environment: [
    { keys: ['plant'], colors: ['#C8DD76'] },
    { keys: ['meat'], colors: ['#C96A72'] },
    { keys: ['temperature'], colors: ['#D7A568'] },
    { keys: ['avgStress'], colors: ['#D7A568'] },
    { keys: ['light'], colors: ['#8D969F'] },
  ],
  Genetic: [
    { keys: ['diversity'], colors: ['#AAA0EE'] },
    { keys: ['avgConnections'], colors: ['#AAA0EE'] },
    { keys: ['avgHidden'], colors: ['#8BB8AE'] },
    { keys: ['mutations'], colors: ['#8D969F'] },
    { keys: ['avgSensor'], colors: ['#E4E8ED'] },
    { keys: ['avgDiet'], colors: ['#C96A72'] },
    { keys: ['avgTempOpt'], colors: ['#D7A568'] },
    { keys: ['avgTempTol'], colors: ['#D7A568'] },
  ],
  Mortality: [
    { keys: ['dStarvation', 'dStress', 'dToxicity', 'dPredation', 'dAge'], colors: ['#8D969F', '#D7A568', '#B8B070', '#C96A72', '#535D68'] },
  ],
};

export function AnalyticsPanel() {
  const [data, setData] = useState<HistData | null>(null);
  const [group, setGroup] = useState<string>('Population');
  const [win, setWin] = useState<number>(0);
  const [cmp, setCmp] = useState<{ meta: SaveMeta; data: HistData['history']; settings: Record<string, unknown>; interventions: unknown[] } | null>(null);
  const [saves, setSaves] = useState<SaveMeta[]>([]);
  const hud = useStore((s) => s.hud);
  const settings = useStore((s) => s.settings);
  const branch = useStore((s) => s.branch);
  const [useBranch, setUseBranch] = useState(true);
  const toast = useStore((s) => s.toast);

  useEffect(() => {
    let alive = true;
    const pull = () => client().request<HistData>({ type: 'request', what: 'history' }).then((d) => alive && d && setData(d));
    pull();
    const t = setInterval(pull, 2000);
    listSaves().then(setSaves);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const range = useMemo<[number, number] | undefined>(() => {
    if (!win || !data?.history.t.length) return undefined;
    const tEnd = data.history.t[data.history.t.length - 1];
    return [tEnd - win, tEnd];
  }, [win, data]);

  const annotations: Annotation[] = useMemo(() => (data?.timeline ?? []).filter((e) => e.kind === 'event' || e.kind === 'intervention' || e.kind === 'extinction' || e.kind === 'innovation').map((e) => ({ t: e.t, label: `${e.label}${e.detail ? ' · ' + e.detail : ''}`, color: e.kind === 'intervention' ? '#D7A568' : e.kind === 'extinction' ? '#535D68' : e.kind === 'innovation' ? '#8BB8AE' : '#C96A72' })), [data]);

  if (hud?.mode === 'lab') return <LabAnalytics />;
  if (!data) return <div className="note">Loading records…</div>;
  const h = data.history;
  const mk = (key: SeriesKey, color: string): Series => ({ values: h.data[key] ?? [], t: h.t, color, label: SERIES_INFO[key].label });

  const speciesSeries = (() => {
    if (group !== 'Species') return [];
    const totals = new Map<number, number>();
    for (const s of h.species) for (const k in s) totals.set(+k, (totals.get(+k) ?? 0) + s[+k]);
    const top = Array.from(totals.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id]) => id);
    const byId = new Map(data.species.map((s) => [s.id, s]));
    return top.map((id) => ({ values: h.species.map((s) => s[id] ?? 0), t: h.t, color: `hsl(${byId.get(id)?.hue ?? 0},32%,64%)`, label: byId.get(id)?.name ?? `#${id}` }));
  })();

  const loadCompare = async (id: string) => {
    if (id === '__branch') { setCmp(null); setUseBranch(true); return; }
    setUseBranch(false);
    if (!id) { setCmp(null); return; }
    try {
      const st = await loadSave(id) as { history: HistData['history']; settings: Record<string, unknown>; interventions: unknown[] };
      const meta = saves.find((s) => s.id === id)!;
      setCmp({ meta, data: st.history, settings: st.settings, interventions: st.interventions ?? [] });
    } catch (e) { toast(`Could not load comparison: ${(e as Error).message}`, 'error'); }
  };

  // live branch A of a counterfactual fork takes the place of a stored comparison
  const live = branch && useBranch && !cmp;
  const eff = live
    ? { meta: { id: '__branch', simTime: branch.time } as SaveMeta, data: branch.history, settings: branch.settings as unknown as Record<string, unknown>, interventions: [] as unknown[] }
    : cmp;

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
        <div className="seg">{[...Object.keys(GROUPS), 'Species', 'Energy'].map((g) => <button key={g} className={group === g ? 'on' : ''} onClick={() => setGroup(g)}>{g}</button>)}</div>
        <div className="seg">{[[0, 'All'], [300, '5m'], [1800, '30m'], [7200, '2h']].map(([v, l]) => <button key={v} className={win === v ? 'on' : ''} onClick={() => setWin(v as number)}>{l}</button>)}</div>
        <span style={{ flex: 1 }} />
        <button className="chip" onClick={() => downloadText(`${settings?.name ?? 'experiment'}-history.csv`, toCSV(h), 'text/csv')}>{Icon.download}CSV</button>
      </div>
      <div className="note" style={{ marginBottom: 12 }}>
        All series are measured from the running simulation, sampled each simulated second and averaged into {h.interval}s bins (older data is merged to keep memory bounded). Dashed vertical lines mark events (coral), interventions (amber), extinctions (grey) and body-form innovations that spread (teal). Temporal coincidence does not establish causation.
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14 }}>
        <span className="label">Compare with</span>
        <select value={eff?.meta.id ?? ''} onChange={(e) => loadCompare(e.target.value)} style={{ flex: 1 }}>
          <option value="">— none —</option>
          {branch && <option value="__branch">{branch.label} · live, t={Math.round(branch.time)}s · {branch.population} organisms · {branch.species} clusters</option>}
          {saves.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.auto ? 'autosave' : 'saved'} {new Date(s.savedAt).toLocaleString()} · t={Math.round(s.simTime)}s</option>)}
        </select>
      </div>
      {live && <div className="note" style={{ marginBottom: 10 }}>Branch A is the unchanged continuation of this experiment from the fork, running in the background and kept at the same simulated time. Dashed lines show branch A; solid lines show the current branch. Differences after the fork come only from what you changed (the simulation is deterministic).</div>}
      {eff && <CompareTable a={settings as unknown as Record<string, unknown>} b={eff.settings} aTime={hud?.time ?? 0} bTime={eff.meta.simTime} bInterventions={eff.interventions.length} />}
      {group === 'Species' && (
        <div className="card">
          <h3><span>Population by genetic cluster (top 10, stacked)</span></h3>
          <Chart series={speciesSeries} stacked height={200} range={range} annotations={annotations} />
          <div className="legend" style={{ marginTop: 6 }}>{speciesSeries.map((s) => <span key={s.label}><i style={{ background: s.color }} />{s.label}</span>)}</div>
        </div>
      )}
      {group === 'Species' && (() => {
        const plans: [SeriesKey, string][] = [['planVermiform', 'hsl(160,32%,60%)'], ['planRadial', 'hsl(35,40%,62%)'], ['planBilateral', 'hsl(200,38%,64%)'], ['planAsymmetric', 'hsl(285,30%,66%)']];
        const series = plans.map(([k, c]) => mk(k, c));
        return (
          <div className="card" style={{ marginTop: 12 }}>
            <h3><span>Population by founding body plan (stacked)</span><span className="mono muted">organisms</span></h3>
            <Chart series={series} stacked height={160} range={range} annotations={annotations} />
            <div className="legend" style={{ marginTop: 6 }}>{plans.map(([k, c]) => <span key={k}><i style={{ background: c }} />{SERIES_INFO[k].label}</span>)}</div>
            <div className="note" style={{ marginTop: 6 }}>Each lineage keeps the body plan of the founder it descends from, even as its body evolves.</div>
            {eff && (() => {
              const other = plans.map(([k, c]) => ({ values: eff.data.data[k] ?? [], t: eff.data.t, color: c, label: SERIES_INFO[k].label }));
              return <>
                <h3 style={{ marginTop: 14 }}><span>{live ? 'Branch A (unchanged)' : 'Comparison run'}</span><span className="mono muted">organisms</span></h3>
                <Chart series={other} stacked height={160} range={range} />
              </>;
            })()}
          </div>
        );
      })()}
      {group === 'Energy' && <EnergyLedger />}
      {GROUPS[group] && (
        <div className="grid2">
          {GROUPS[group].filter((g) => g.keys[0] !== 'avgBirthSize' || settings?.development).map((g) => {
            const series = g.keys.map((k, i) => mk(k, g.colors[i]));
            if (eff) g.keys.forEach((k, i) => series.push({ values: eff.data.data[k] ?? [], t: eff.data.t, color: g.colors[i], label: `${SERIES_INFO[k].label} (${live ? 'branch A' : 'cmp'})`, dashed: true }));
            const info = SERIES_INFO[g.keys[0]];
            return (
              <div className="card" key={g.keys.join()}>
                <h3><span>{g.keys.length > 1 && group !== 'Mortality' ? g.keys.map((k) => SERIES_INFO[k].label).join(' · ') : group === 'Mortality' ? 'Deaths per second by cause' : info.label}</span><span className="mono muted">{info.unit}</span></h3>
                <Chart series={series} range={range} annotations={annotations} />
                {g.keys.length > 1 && <div className="legend">{g.keys.map((k, i) => <span key={k}><i style={{ background: g.colors[i] }} />{SERIES_INFO[k].label.replace('Deaths: ', '')}</span>)}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function toCSV(h: HistData['history']) {
  const keys = Object.keys(h.data);
  const rows = [['time', ...keys].join(',')];
  for (let i = 0; i < h.t.length; i++) rows.push([h.t[i].toFixed(1), ...keys.map((k) => +(h.data[k][i] ?? 0).toFixed(4))].join(','));
  return rows.join('\n');
}

function CompareTable({ a, b, aTime, bTime, bInterventions }: { a: Record<string, unknown>; b: Record<string, unknown>; aTime: number; bTime: number; bInterventions: number }) {
  const g = (o: Record<string, unknown>, p: string) => p.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown>)?.[k], o);
  const rows: [string, string][] = [['Name', 'name'], ['Seed', 'seed'], ['Preset', 'preset'], ['Initial population', 'initialPopulation'], ['Mutation rate', 'mutation.rate'], ['Mutation intensity', 'mutation.intensity'], ['Predation', 'predation'], ['Sexual reproduction', 'sexual'], ['Resource abundance', 'world.abundance'], ['Regeneration', 'world.regen'], ['Base temperature', 'world.tempBase']];
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3><span>Experiment comparison</span><span className="muted">current · comparison (dashed)</span></h3>
      <table style={{ width: '100%', fontSize: 11.5, borderCollapse: 'collapse' }}>
        <tbody>
          {rows.map(([l, p]) => { const va = String(g(a, p)), vb = String(g(b, p)); return <tr key={p}><td className="dim">{l}</td><td className="mono" style={{ textAlign: 'right' }}>{va}</td><td className={`mono ${va !== vb ? 'warn' : ''}`} style={{ textAlign: 'right' }}>{vb}</td></tr>; })}
          {([['Limb feathering', (x: Record<string, unknown>) => x.feathering !== false], ['Developmental growth', (x: Record<string, unknown>) => !!x.development], ['Rhythmic motor control', (x: Record<string, unknown>) => !!x.cpg], ['Diffusing odour', (x: Record<string, unknown>) => !!x.odour]] as [string, (x: Record<string, unknown>) => boolean][]).map(([l, f]) => {
            const va = f(a) ? 'on' : 'off', vb = f(b) ? 'on' : 'off';
            return <tr key={l}><td className="dim">{l}</td><td className="mono" style={{ textAlign: 'right' }}>{va}</td><td className={`mono ${va !== vb ? 'warn' : ''}`} style={{ textAlign: 'right' }}>{vb}</td></tr>;
          })}
          <tr><td className="dim">Simulated duration</td><td className="mono" style={{ textAlign: 'right' }}>{aTime.toFixed(0)} s</td><td className="mono" style={{ textAlign: 'right' }}>{bTime.toFixed(0)} s</td></tr>
          <tr><td className="dim">Interventions (comparison)</td><td /><td className="mono" style={{ textAlign: 'right' }}>{bInterventions}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function EnergyLedger() {
  const [d, setD] = useState<{ ledger: Record<string, number>; time: number } | null>(null);
  useEffect(() => {
    const pull = () => client().request<{ ledger: Record<string, number>; time: number }>({ type: 'request', what: 'diagnostics' }).then(setD);
    pull();
    const t = setInterval(pull, 2000);
    return () => clearInterval(t);
  }, []);
  if (!d) return null;
  const L = d.ledger;
  const rows: [string, string, number][] = [
    ['Source', 'Energy seeded from outside (founders, immigrants, spawns)', L.seeded],
    ['Source', 'Plant biomass regrowth is environmental input (see plant chart)', NaN],
    ['Intake', 'Plant matter eaten (after efficiency)', L.plantEaten],
    ['Intake', 'Carrion eaten (after efficiency)', L.meatEaten],
    ['Transfer', 'Predation: drained from victims', L.predationDrained],
    ['Transfer', 'Predation: gained by predators', L.predationGain],
    ['Sink', 'Basal metabolism', L.basal],
    ['Sink', 'Movement (mechanical work + activation)', L.movement],
    ['Sink', 'Neural, sensory, defence, signalling upkeep', L.upkeep],
    ['Sink', 'Thermal stress', L.stress],
    ['Sink', 'Feeding activity', L.feeding],
    ['Transfer', 'Parent → offspring energy', L.reproductionTransfer],
    ['Sink', 'Body construction for offspring', L.build],
    ['Return', 'Carcass biomass returned to environment', L.carcass],
  ];
  return (
    <div className="card">
      <h3><span>Energy ledger (cumulative)</span><span className="mono muted">t={d.time.toFixed(0)}s</span></h3>
      <table style={{ width: '100%', fontSize: 11.5, borderCollapse: 'collapse' }}>
        <tbody>{rows.map(([k, l, v], i) => <tr key={i}><td className="muted" style={{ width: 70 }}>{k}</td><td className="dim">{l}</td><td className="mono" style={{ textAlign: 'right' }}>{isNaN(v) ? '' : v.toFixed(0)}</td></tr>)}</tbody>
      </table>
      <div className="note" style={{ marginTop: 8 }}>The model is an open system: sunlight-driven plant growth is the main energy input. Offspring receive only energy their parents spend, carcasses return at most the embodied construction energy plus half the remaining reserve, and predators gain at most what they drain. Use this ledger to spot exploits.</div>
    </div>
  );
}

function LabAnalytics() {
  const [d, setD] = useState<{ stats: { generation: number; best: number; mean: number; median: number; bestDistance: number; bestEnergy: number }[] } | null>(null);
  useEffect(() => {
    const pull = () => client().request<typeof d>({ type: 'request', what: 'lab' }).then(setD);
    pull();
    const t = setInterval(pull, 2000);
    return () => clearInterval(t);
  }, []);
  if (!d) return null;
  const t = d.stats.map((s) => s.generation);
  return (
    <div>
      <div className="note" style={{ marginBottom: 12 }}>Laboratory mode: each trial generation is evaluated for a fixed time under identical conditions, then selected by tournament with elitism. Fitness is an explicit function and does not reflect ecological success.</div>
      <div className="grid2">
        <div className="card"><h3><span>Fitness per generation</span><span className="muted mono">best · mean · median</span></h3>
          <Chart series={[{ t, values: d.stats.map((s) => s.best), color: '#C8DD76', label: 'best' }, { t, values: d.stats.map((s) => s.mean), color: '#8BB8AE', label: 'mean' }, { t, values: d.stats.map((s) => s.median), color: '#8D969F', label: 'median', dashed: true }]} unit="generation" />
        </div>
        <div className="card"><h3><span>Best displacement</span><span className="muted mono">u</span></h3>
          <Chart series={[{ t, values: d.stats.map((s) => s.bestDistance), color: '#E4E8ED', label: 'distance' }]} unit="generation" />
        </div>
        <div className="card"><h3><span>Energy used by best</span><span className="muted mono">E</span></h3>
          <Chart series={[{ t, values: d.stats.map((s) => s.bestEnergy), color: '#D7A568', label: 'energy' }]} unit="generation" />
        </div>
      </div>
    </div>
  );
}

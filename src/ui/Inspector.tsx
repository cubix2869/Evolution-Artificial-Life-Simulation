import { useStore } from '../store';
import { Icon } from './icons';
import { NeuralView } from './NeuralView';
import { AnatomyView } from './Anatomy';
import { bookmark, select } from '../actions';
import { compareTraits } from '../sim/mutation';
import { BIO_RANGES, BIRTH_SIZE_RANGE, birthSizeOf, connectionCount, specimenCode } from '../sim/genome';
import { downloadText, putSpecimen } from '../persistence/db';
import { view } from './WorldView';

function Meter({ v, color = 'var(--accent)' }: { v: number; color?: string }) {
  return <div className="meter"><i style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, background: color }} /></div>;
}

const BIO_LABELS: Record<string, string> = {
  metabolism: 'Basal metabolism', storage: 'Energy storage', tempOpt: 'Temperature optimum', tempTol: 'Temperature tolerance',
  reproThreshold: 'Reproductive threshold', offspringInvest: 'Offspring investment', maturity: 'Maturity age (s)', lifespan: 'Lifespan (s)',
  feedEff: 'Feeding efficiency', diet: 'Diet (0 plant · 1 meat)', sensorRange: 'Sensor range (u)', fov: 'Field of view (rad)',
  chemSense: 'Chemical sensitivity', oscFreq: 'Oscillator freq. (Hz)', defense: 'Defensive spines', toxResist: 'Toxin resistance',
};

export function Inspector() {
  const d = useStore((s) => s.detail);
  const development = useStore((s) => !!s.settings?.development);
  const g = useStore((s) => s.detailGenome);
  const parent = useStore((s) => s.detailParent);
  const sim = useStore((s) => s.similarity);
  const tab = useStore((s) => s.inspectorTab);
  const follow = useStore((s) => s.follow);
  const id = useStore((s) => s.selectedId);
  const set = useStore((s) => s.set);
  const toast = useStore((s) => s.toast);
  if (!id) return null;
  const code = specimenCode(id);
  const alive = d?.alive ?? true;
  return (
    <div className="inspector" role="region" aria-label="Organism inspector">
      <div className="insp-head">
        <button className="ibtn close tip" data-tip="Close (Esc)" aria-label="Close inspector" onClick={() => select(0)}>{Icon.close}</button>
        <div className="code">
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: d ? `hsl(${d.speciesHue},32%,64%)` : 'var(--muted)', display: 'inline-block' }} />
          {code}
          {d?.manual && <span className="tag manual">introduced</span>}
          {g?.engineered && <span className="tag manual">engineered</span>}
        </div>
        {d && (
          <div className="meta">
            <span>Species</span><span>{d.speciesName}</span>
            <span>Generation</span><span className="mono">{d.generation}</span>
            <span>Age</span><span className="mono">{d.age.toFixed(1)} s</span>
            {alive && d.growth !== undefined && d.growth < 1 && <><span>Size</span><span className="mono" title="Juveniles grow to adult size before they can reproduce">{Math.round(d.growth * 100)}% · juvenile</span></>}
            <span>Status</span><span className={alive ? 'accent' : 'crit'}>{alive ? 'Alive' : `Deceased${d.cause ? ` · ${d.cause}` : ''}`}</span>
          </div>
        )}
        <div className="insp-actions">
          {alive && <button className={`chip ${follow ? 'on' : ''}`} onClick={() => set({ follow: !follow })} title="F">{Icon.follow}Follow</button>}
          {alive && view.renderer?.selectedRoot && <button className="chip" onClick={() => { const r = view.renderer!.selectedRoot!; view.cam.focus(r.x, r.y, Math.max(view.cam.tzoom, 2.5)); }}>{Icon.focus}Focus</button>}
          {d && <button className={`chip ${d.bookmarked ? 'on' : ''}`} onClick={() => { bookmark(id, !d.bookmarked); if (!d.bookmarked && g) { putSpecimen({ id: `${code}-${Date.now()}`, name: `${code} · ${d.speciesName}`, savedAt: Date.now(), source: useStore.getState().hud?.name ?? '', genome: g }); toast('Bookmarked and added to the hall of specimens'); } }}>{Icon.bookmark}{d.bookmarked ? 'Bookmarked' : 'Bookmark'}</button>}
          {d?.parentId ? <button className="chip" onClick={() => select(d.parentId)} title="Inspect parent">Parent</button> : null}
        </div>
      </div>
      <div className="tabs">
        {(['overview', 'anatomy', 'brain', 'genome'] as const).map((t) => (
          <button key={t} className={`tab ${tab === t ? 'on' : ''}`} onClick={() => set({ inspectorTab: t, highlightJoint: -1, highlightSensor: null })}>{t[0].toUpperCase() + t.slice(1)}</button>
        ))}
      </div>
      <div className="insp-body">
        {!d && <div className="note">Loading specimen…</div>}
        {d && tab === 'overview' && <Overview />}
        {d && tab === 'anatomy' && <AnatomyView />}
        {d && tab === 'brain' && <NeuralView />}
        {d && tab === 'genome' && g && (
          <div>
            <div className="rows">
              <span className="k">Genome id</span><span className="v">G-{g.id}</span>
              <span className="k">Body plan origin</span><span className="v" style={{ fontFamily: 'var(--sans)' }}>{g.architecture}</span>
              <span className="k">Segments / joints</span><span className="v">{g.segments.length} / {g.segments.length - 1}</span>
              <span className="k">Hidden neurons</span><span className="v">{g.brain.hiddenIds.length}</span>
              <span className="k">Active connections</span><span className="v">{connectionCount(g.brain)}</span>
              {sim !== null && <><span className="k">Similarity to parent</span><span className="v">{(sim * 100).toFixed(1)}%</span><Meter v={sim} color="var(--neural)" /></>}
            </div>
            {parent && (
              <div className="section">
                <div className="label"><span>Compared with parent</span><span className="mono">G-{parent.id}</span></div>
                <div className="diffs">
                  {compareTraits(g, parent).map((r) => (
                    <span key={r.label} style={{ display: 'contents' }}><span className="dim">{r.label}</span><span className="v">{r.text}</span></span>
                  ))}
                  {compareTraits(g, parent).length === 0 && <span className="note">No measurable differences (exact copy).</span>}
                </div>
                <div className="note" style={{ marginTop: 6 }}>Differences are neutral descriptions. Whether a change helps depends on the environment and is not assessed here.</div>
              </div>
            )}
            {g.mutations.length > 0 && (
              <div className="section">
                <div className="label"><span>Mutations at birth</span><span className="mono">{g.mutations.length}</span></div>
                <div className="diffs">
                  {g.mutations.slice(0, 16).map((m, i) => (
                    <span key={i} style={{ display: 'contents' }}>
                      <span className="dim">{m.note ?? m.gene} <span className="tag" style={{ marginLeft: 4 }}>{m.kind}</span></span>
                      <span className="v">{m.kind === 'param' && !m.note ? `${m.delta >= 0 ? '+' : ''}${(m.delta * 100).toFixed(1)}%` : ''}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="section">
              <div className="label"><span>Biological genes</span></div>
              <div className="rows">
                {(Object.keys(BIO_RANGES) as (keyof typeof BIO_RANGES)[]).map((k) => {
                  const [lo, hi] = BIO_RANGES[k];
                  const v = g.bio[k];
                  return <span key={k} style={{ display: 'contents' }}><span className="k">{BIO_LABELS[k]}</span><span className="v">{v.toFixed(Math.abs(v) >= 10 ? 0 : 2)}</span><Meter v={(v - lo) / (hi - lo)} color="var(--muted)" /></span>;
                })}
                {development && (() => {
                  const v = birthSizeOf(g), [lo, hi] = BIRTH_SIZE_RANGE;
                  return <span style={{ display: 'contents' }}><span className="k" title="Linear size of offspring at birth, as a fraction of adult size. Larger offspring cost the parent more but start out more capable.">Birth size</span><span className="v">{v.toFixed(2)}</span><Meter v={(v - lo) / (hi - lo)} color="var(--muted)" /></span>;
                })()}
              </div>
            </div>
            <div className="section">
              <div className="label"><span>Appearance genes</span></div>
              <div className="rows">
                <span className="k">Pigment hue</span><span className="v">{g.look.hue.toFixed(0)}°</span>
                <span className="k">Translucency</span><span className="v">{g.look.translucency.toFixed(2)}</span>
                <span className="k">Pattern</span><span className="v">{g.look.pattern.toFixed(2)}</span>
              </div>
            </div>
            <div className="insp-actions" style={{ marginTop: 16 }}>
              <button className="chip" onClick={() => downloadText(`${code}.genome.json`, JSON.stringify({ format: 'evolution-genome', version: 1, genome: g }, null, 1))}>{Icon.download}Export genome</button>
              <button className="chip" onClick={() => { useStore.setState({ clipboardGenome: g, tool: 'organism' }); useStore.getState().setToolOpts({ spawnKind: 'specimen' }); toast('Genome ready: click in the world to spawn a copy'); }}>{Icon.clone}Spawn copy</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Overview() {
  const d = useStore((s) => s.detail)!;
  const g = useStore((s) => s.detailGenome);
  if (!d.alive) {
    return (
      <div>
        <div className="rows">
          <span className="k">Lifespan</span><span className="v">{d.age.toFixed(1)} s</span>
          <span className="k">Cause of death</span><span className="v" style={{ fontFamily: 'var(--sans)' }}>{d.cause ?? '—'}</span>
          <span className="k">Offspring</span><span className="v">{d.offspring}</span>
          <span className="k">Body mass</span><span className="v">{d.mass.toFixed(2)}</span>
        </div>
        <div className="note" style={{ marginTop: 12 }}>Preserved specimen record. The genome remains available for inspection, export, and re-introduction.</div>
      </div>
    );
  }
  const b = d.budget;
  const spend = b.basal + b.move + b.neural + b.sensor + b.stress;
  const tempDev = g ? d.temperature - g.bio.tempOpt : 0;
  return (
    <div>
      <div className="rows">
        <span className="k">Energy</span><span className="v">{d.energy.toFixed(0)} / {d.Emax.toFixed(0)}</span>
        <Meter v={d.energy / d.Emax} color={d.energy / d.Emax < 0.2 ? 'var(--crit)' : 'var(--energy)'} />
        <span className="k">Physical integrity</span><span className="v">{(d.health * 100).toFixed(0)}%</span>
        <Meter v={d.health} color={d.health < 0.4 ? 'var(--crit)' : 'var(--accent)'} />
        <span className="k">Speed (smoothed)</span><span className="v">{d.speed.toFixed(1)} u/s</span>
        <span className="k">Distance travelled</span><span className="v">{d.distance.toFixed(0)} u</span>
        <span className="k">Energy consumed</span><span className="v">{d.energyUsed.toFixed(0)}</span>
        <span className="k">Food consumed</span><span className="v">{d.foodEaten.toFixed(0)}{d.meatEaten > 0 ? ` + ${d.meatEaten.toFixed(0)} meat` : ''}</span>
        <span className="k">Offspring</span><span className="v">{d.offspring}</span>
        <span className="k">Body mass · length</span><span className="v">{d.mass.toFixed(2)} · {d.length.toFixed(0)} u</span>
        <span className="k">Local temperature</span><span className="v">{d.temperature.toFixed(2)} <span className={Math.abs(tempDev) > (g?.bio.tempTol ?? 1) ? 'warn' : 'muted'}>({tempDev >= 0 ? '+' : ''}{tempDev.toFixed(2)})</span></span>
        <span className="k">Environmental stress</span><span className={`v ${d.stress > 0.3 ? 'warn' : ''}`}>{d.stress.toFixed(2)} E/s</span>
      </div>
      <div className="section">
        <div className="label"><span>Energy budget</span><span className="mono">{(b.intake - spend >= 0 ? '+' : '') + (b.intake - spend).toFixed(2)} E/s</span></div>
        <BudgetBar b={b} />
        <div className="note" style={{ marginTop: 6 }}>dE/dt = intake − basal − movement − neural & sensory upkeep − feeding/signalling − thermal stress (1 s average).</div>
      </div>
      <div className="section">
        <div className="label"><span>Actuators</span></div>
        <div className="rows">
          <span className="k">Feeding drive</span><span className="v">{d.feed.toFixed(2)}</span>
          <span className="k">Motor effort</span><span className="v">{(d.effort * 100).toFixed(0)}%</span>
          <Meter v={d.effort} color="var(--neural)" />
        </div>
      </div>
    </div>
  );
}

function BudgetBar({ b }: { b: { basal: number; move: number; neural: number; sensor: number; stress: number; intake: number } }) {
  const items: [string, number, string][] = [['Basal', b.basal, '#535D68'], ['Movement', b.move, '#8BB8AE'], ['Neural/sensor', b.neural, '#AAA0EE'], ['Feed/signal', b.sensor, '#8D969F'], ['Stress', b.stress, '#D7A568']];
  const total = Math.max(b.intake, items.reduce((s, x) => s + x[1], 0), 0.01);
  return (
    <div>
      <div style={{ display: 'flex', height: 6, borderRadius: 2, overflow: 'hidden', background: 'var(--border-2)' }}>
        {items.map(([l, v, c]) => <i key={l} title={`${l} ${v.toFixed(2)} E/s`} style={{ width: `${(v / total) * 100}%`, background: c }} />)}
      </div>
      <div style={{ display: 'flex', height: 6, borderRadius: 2, overflow: 'hidden', background: 'var(--border-2)', marginTop: 3 }}>
        <i style={{ width: `${(b.intake / total) * 100}%`, background: 'var(--energy)' }} title={`Intake ${b.intake.toFixed(2)} E/s`} />
      </div>
      <div className="legend" style={{ marginTop: 6 }}>
        {items.map(([l, v, c]) => <span key={l}><i style={{ background: c }} />{l} <span className="mono">{v.toFixed(2)}</span></span>)}
        <span><i style={{ background: 'var(--energy)' }} />Intake <span className="mono">{b.intake.toFixed(2)}</span></span>
      </div>
    </div>
  );
}

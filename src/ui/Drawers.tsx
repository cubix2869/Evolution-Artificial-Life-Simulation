import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { Icon } from './icons';
import { TOOLS, PANELS, OVERLAYS } from './Shell';
import type React from 'react';
import { AnalyticsPanel } from './Analytics';
import { HistoryPanel } from './History';
import { LaboratoryPanel, ExperimentPanel } from './Laboratory';
import { deleteSpecimen, downloadText, listSpecimens, pickFile, putSpecimen, StoredSpecimen } from '../persistence/db';
import { GenomeThumb } from './Anatomy';
import { BIO_RANGES, Genome, LIMITS, cloneGenome, isGenomeLike } from '../sim/genome';
import { compareTraits, geneticDistance, syncMirrors } from '../sim/mutation';

export function Drawers() {
  const panel = useStore((s) => s.panel);
  const set = useStore((s) => s.set);
  if (!panel) return null;
  const titles: Record<string, string> = { analytics: 'Observation records', history: 'Evolutionary history', laboratory: 'Laboratory', experiment: 'New experiment', specimens: 'Hall of specimens', help: 'Controls & model notes' };
  const narrow = panel === 'experiment' || panel === 'help' || panel === 'specimens' || panel === 'laboratory';
  return (
    <div className={`drawer ${narrow ? 'narrow' : ''}`} role="region" aria-label={titles[panel]} style={narrow ? { width: 'min(500px, calc(100vw - 88px))' } : undefined}>
      <div className="drawer-head">
        <h2>{titles[panel]}</h2>
        <span className="spacer" />
        <button className="ibtn" aria-label="Close panel" onClick={() => set({ panel: null })}>{Icon.close}</button>
      </div>
      <div className="drawer-body">
        {panel === 'analytics' && <AnalyticsPanel />}
        {panel === 'history' && <HistoryPanel />}
        {panel === 'laboratory' && <LaboratoryPanel />}
        {panel === 'experiment' && <ExperimentPanel />}
        {panel === 'specimens' && <Specimens />}
        {panel === 'help' && <Help />}
      </div>
    </div>
  );
}

function Specimens() {
  const [list, setList] = useState<StoredSpecimen[]>([]);
  const [cmp, setCmp] = useState<string[]>([]);
  const [editing, setEditing] = useState<StoredSpecimen | null>(null);
  const toast = useStore((s) => s.toast);
  const refresh = () => listSpecimens().then(setList);
  useEffect(() => { refresh(); }, []);
  const use = (sp: StoredSpecimen) => {
    useStore.setState({ clipboardGenome: sp.genome as Genome, tool: 'organism', panel: null });
    useStore.getState().setToolOpts({ spawnKind: 'specimen' });
    toast('Click in the world to introduce this specimen');
  };
  const a = list.find((x) => x.id === cmp[0]), b = list.find((x) => x.id === cmp[1]);
  if (editing) return <GenomeEditor sp={editing} onDone={() => { setEditing(null); refresh(); }} />;
  return (
    <div>
      <div className="note" style={{ marginBottom: 12 }}>Bookmarked organisms and laboratory results are preserved here across experiments. Select two to compare.</div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button className="btn" onClick={async () => { const t = await pickFile('.json'); if (!t) return; try { const p = JSON.parse(t); const g = p.genome ?? p; if (!isGenomeLike(g)) throw new Error('not a genome file'); await putSpecimen({ id: `import-${Date.now()}`, name: 'Imported genome', savedAt: Date.now(), source: 'file', genome: g }); refresh(); } catch (e) { toast(`Import failed: ${(e as Error).message}`, 'error'); } }}>{Icon.upload}Import genome</button>
      </div>
      {a && b && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3><span>{a.name} vs {b.name}</span><span className="mono">d={geneticDistance(a.genome as Genome, b.genome as Genome).toFixed(2)}</span></h3>
          <div className="diffs">{compareTraits(a.genome as Genome, b.genome as Genome).map((r) => <span key={r.label} style={{ display: 'contents' }}><span className="dim">{r.label}</span><span className="v">{r.text}</span></span>)}</div>
        </div>
      )}
      <div className="list">
        {list.map((sp) => {
          const g = sp.genome as Genome;
          return (
            <div key={sp.id} className="item" style={{ gridTemplateColumns: '24px 104px 1fr', alignItems: 'center' }}>
              <input type="checkbox" checked={cmp.includes(sp.id)} onChange={(e) => setCmp(e.target.checked ? [...cmp, sp.id].slice(-2) : cmp.filter((x) => x !== sp.id))} />
              <GenomeThumb genome={g} hue={g.look.hue} w={100} h={56} />
              <div>
                <div>{sp.name}{g.engineered && <span className="tag manual" style={{ marginLeft: 6 }}>engineered</span>}</div>
                <div className="muted" style={{ fontSize: 11 }}>{sp.source} · {new Date(sp.savedAt).toLocaleDateString()} · {g.segments.length} seg · {g.brain.hiddenIds.length} hidden</div>
                <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                  <button className="chip" onClick={() => use(sp)}>Introduce</button>
                  <button className="chip" onClick={() => setEditing(sp)}>Edit genome</button>
                  <button className="chip" onClick={() => downloadText(`${sp.name.replace(/[^\w-]+/g, '_')}.genome.json`, JSON.stringify({ format: 'evolution-genome', version: 1, genome: g }, null, 1))}>Export</button>
                  <button className="chip" onClick={() => deleteSpecimen(sp.id).then(refresh)}>Remove</button>
                </div>
              </div>
            </div>
          );
        })}
        {!list.length && <div className="note">No specimens yet. Bookmark an organism in the inspector, or save a laboratory result.</div>}
      </div>
    </div>
  );
}

const EDIT_BIO: (keyof typeof BIO_RANGES)[] = ['metabolism', 'diet', 'tempOpt', 'tempTol', 'reproThreshold', 'offspringInvest', 'sensorRange', 'fov', 'oscFreq', 'defense'];

function GenomeEditor({ sp, onDone }: { sp: StoredSpecimen; onDone: () => void }) {
  const [g, setG] = useState<Genome>(() => cloneGenome(sp.genome as Genome));
  const toast = useStore((s) => s.toast);
  const up = (fn: (x: Genome) => void) => { const c = cloneGenome(g); fn(c); syncMirrors(c); setG(c); };
  return (
    <div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 12 }}>
        <GenomeThumb genome={g} hue={g.look.hue} w={160} h={100} />
        <div className="note">Edits are previewed live. Saved results are marked as manually engineered and remain marked in any experiment they are introduced into.</div>
      </div>
      <div className="label">Biological genes</div>
      {EDIT_BIO.map((k) => {
        const [lo, hi] = BIO_RANGES[k];
        return <div className="field" key={k}><span className="k">{k}</span><input type="range" min={lo} max={hi} step={(hi - lo) / 100} value={g.bio[k]} onChange={(e) => up((x) => { x.bio[k] = +e.target.value; })} /><span className="v">{g.bio[k].toFixed(2)}</span></div>;
      })}
      <div className="label" style={{ marginTop: 12 }}>Segments</div>
      {g.segments.map((s, i) => s.mirrorOf === -1 && (
        <div key={s.id} className="field" style={{ gridTemplateColumns: '50px 1fr 1fr 1fr' }}>
          <span className="k mono">{i === 0 ? 'Head' : `#${i}`}</span>
          <input type="range" title="length" min={LIMITS.length[0]} max={LIMITS.length[1]} step={0.5} value={s.length} onChange={(e) => up((x) => { x.segments[i].length = +e.target.value; })} />
          <input type="range" title="radius" min={LIMITS.radius[0]} max={Math.min(LIMITS.radius[1], s.length * 0.75)} step={0.1} value={s.radius} onChange={(e) => up((x) => { x.segments[i].radius = +e.target.value; })} />
          {i > 0 ? <input type="range" title="rest angle" min={-Math.PI} max={Math.PI} step={0.05} value={s.restAngle} onChange={(e) => up((x) => { x.segments[i].restAngle = +e.target.value; })} /> : <span />}
        </div>
      ))}
      <div className="note">Columns: length · radius · rest angle. Values are clamped to valid anatomy when introduced.</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button className="btn primary" onClick={() => { const e = { ...g, engineered: true }; putSpecimen({ id: `eng-${Date.now()}`, name: `${sp.name} (engineered)`, savedAt: Date.now(), source: 'genome editor', genome: e }).then(() => { toast('Engineered specimen saved'); onDone(); }); }}>Save as engineered specimen</button>
        <button className="btn" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

function Help() {
  const keys: [string, string][] = [['Space', 'Play / pause'], ['+ / −', 'Simulation speed'], ['F', 'Focus & follow selected organism'], ['Esc', 'Clear selection / close panel'], ['R', 'Reset camera'], ['1–8', 'Natural · Energy · Genetic · Physical · Ecological · Neural · Lineage · Trail'], ['Tab', 'Hide / show interface'], ['H', 'Observation mode'], ['WASD / arrows', 'Pan'], ['Wheel / pinch', 'Zoom at cursor'], ['`', 'Diagnostics']];
  const row = (icon: React.ReactNode, name: string, text: string) => (
    <div className="guide-row" key={name}><span className="gi">{icon}</span><span><b>{name}</b><span className="dim">{text}</span></span></div>
  );
  const after = (tip: string) => tip.split(' · ').slice(1).join(' · ');
  return (
    <div>
      <div className="label" style={{ marginBottom: 6 }}>The interface</div>
      <div className="note" style={{ marginBottom: 8 }}>Everything on screen is the live simulation. Nothing is scripted: you can only change conditions and watch what evolves.</div>
      <div className="guide">
        <div className="guide-h">Tools (left bar, top): change the world</div>
        {TOOLS.map((t) => row(Icon[t.icon], t.name, after(t.tip)))}
        <div className="guide-h">Panels (left bar, below): look closer</div>
        {PANELS.map((p) => row(Icon[p.icon], p.name, after(p.tip)))}
        {row(Icon.experiment, 'New experiment', 'start a preset world (GENESIS, FROST, THE LONG WALK…) or your own settings')}
        <div className="guide-h">Bottom bar: time and views</div>
        {row(Icon.play, 'Speed', 'pause, slow down or speed up time; the small number shows the speed actually achieved')}
        {OVERLAYS.map((o) => row(<span className="mono">{o.key}</span>, `${o.label} view`, o.desc.charAt(0).toLowerCase() + o.desc.slice(1)))}
        <div className="guide-h">Inspector (right, when an organism is selected)</div>
        {row(Icon.inspect, 'Overview · Anatomy · Brain · Genome', 'its energy budget, body plan, live neural network and inherited genes')}
      </div>
      <div className="label" style={{ margin: '16px 0 6px' }}>Keyboard</div>
      <div className="list" style={{ marginBottom: 18 }}>
        {keys.map(([k, v]) => <div className="item" key={k} style={{ gridTemplateColumns: '110px 1fr' }}><span className="mono">{k}</span><span className="dim">{v}</span></div>)}
      </div>
      <div className="label" style={{ marginBottom: 6 }}>Things to try</div>
      <div className="note" style={{ fontSize: 12, color: 'var(--text-2)', marginBottom: 18 }}>
        <p><b>Why worms win without feathering.</b> In GENESIS, open Laboratory → Save &amp; export → Fork (counterfactual), then untick Laboratory → Conditions → Limb feathering. Within about ten minutes the undulating vermiform plan usually replaces the limbed plans in your branch while they persist in branch A. Compare in Observation → Species → Population by founding body plan.</p>
        <p><b>Small or large offspring.</b> Tick Laboratory → Conditions → Developmental growth. Offspring are born small and grow, and their birth size is itself a gene: watch Observation → Physical → Mean birth size, or a selected organism's Birth size in the inspector.</p>
        <p><b>Winters.</b> Start FROST or SCARCITY from New experiment and watch Observation → Population around the first winter (about 12–18 simulated minutes), then Evolutionary history → Trait history for how preferred temperature and tolerance shift.</p>
        <p><b>Predators.</b> Select an organism with mandibles (a carnivore) and follow it with F. Observation → Mortality shows how many deaths are kills, and the Energy tab how much of all intake comes from predation.</p>
        <p><b>Evolve chemotaxis.</b> Start THE LONG WALK, then choose Laboratory → Trial → Objective → Reach a resource. At MAX, within a minute or two (about 75–150 generations) most populations learn to move up the smell gradient toward the resource from any start. Laboratory → Conditions → Rhythmic motor control gives them a different motor system to evolve with.</p>
        <p><b>Breed a swimmer.</b> Start THE LONG WALK from New experiment, let it run for a few minutes at MAX, keep the best with Laboratory → Trial → Save to specimens, then start an ecosystem and place it with Hall of specimens → Introduce.</p>
      </div>
      <div className="label" style={{ marginBottom: 6 }}>Model notes</div>
      <div className="note" style={{ fontSize: 12, color: 'var(--text-2)' }}>
        <p><b>Locomotion.</b> Bodies are rigid capsule segments linked by motorised revolute joints (PD control, torque-limited). The world is top-down with no gravity: organisms move only by pushing against the ground through anisotropic resistance (sideways drag exceeds lengthwise drag), a simplified resistive-force model. Limbs set off their parent's axis feather on the return stroke (about a third of the sideways drag, as oars and fins do), so rowing works as well as undulating; without that, a limb swept back and forth undoes on the way back what it gained on the way forward. With resistance removed the centre of mass cannot move; this is covered by automated tests.</p>
        <p><b>Brains.</b> Each organism runs a small recurrent network (tanh) at 15 Hz. Inputs: energy, integrity, age, head speed and spin, an internal oscillator, three-sector vision for food and organisms (blocked by rocks, shortened at night), left/right chemical antennae, signal chemical, temperature deviation, terrain, toxicity, touch, light, and joint angles. Outputs: one target angle per joint, feeding, reproduction readiness, signal emission and motor effort. No output encodes a behaviour such as "hunt". With rhythmic motor control on (Laboratory → Conditions), each joint instead follows a built-in oscillation at the genome's oscillator frequency, lagging down the body and mirrored on opposite sides, and the brain's joint outputs set how strongly each joint strokes. With diffusing odour on, the smell senses read a wide blur of plant and carrion density, so food can be smelt from about 100 units away. With Hebbian plasticity on, input weights drift during a lifetime with how often an input and a hidden unit are active together, and relax back toward the inherited values within seconds; what is learned is not passed on.</p>
        <p><b>Metabolism.</b> Basal cost ∝ mass^0.75 (allometric abstraction), plus mechanical work |τ·ω|, activation, neural/sensory upkeep, thermal stress ∝ (deviation beyond tolerance)², feeding and signalling. Energy enters only through feeding; plants grow logistically and are the environment's energy input.</p>
        <p><b>Reproduction.</b> Asexual by default when mature, above a genetic energy threshold, after a cooldown and with readiness output. The parent pays the offspring's starting energy plus body construction; offspring inherit a mutated copy of the genome. Optional sexual mode uses gene-identity-aligned crossover. With developmental growth on, offspring are born small (60% of adult size to begin with) with only the core of the body formed: deeper segments start as small buds and grow out in order of depth as the juvenile develops. Growth costs construction energy, and juveniles cannot breed. Birth size is itself a gene (35–100% of adult size), so lineages can evolve toward many cheap, small offspring or fewer large, capable ones. Rare major mutations can duplicate a whole limb, copying its motor wiring.</p>
        <p><b>Feeding and predation.</b> Plants and carrion are eaten from cells within reach of the mouth; a genetic diet value trades plant for meat digestion. When predation is on, a feeding organism with enough carnivory bites any organism whose body is within a few units of its mouth. A bite drains at most the prey's reserve, returns only part of it to the predator, costs effort, and is weakened by the prey's defence, which also injures the attacker. Organisms with a mostly-meat diet show coral mandibles at the head.</p>
        <p><b>Clusters.</b> "Species" are genetic clusters defined by a distance threshold. This is an operational simulation definition, not biological taxonomy or phylogeny.</p>
        <p><b>Determinism.</b> Experiments are seeded (sfc32 PRNG, saved with state). Re-running the same seed and settings in the same browser reproduces results closely; cross-device floating-point differences may cause divergence.</p>
      </div>
    </div>
  );
}

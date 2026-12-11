import { useState } from 'react';
import type React from 'react';
import { stopBranch } from '../branch';
import { soundscape } from '../audio';
import { useStore, SPEEDS, speedLabel, Tool, Overlay, Panel } from '../store';
import { Icon } from './icons';
import { setSpeed, togglePause } from '../actions';
import { ARCHITECTURES } from '../sim/genome';
import { EVENT_INFO, EventType } from '../sim/world';
import { view } from './WorldView';

export function fmtTime(t: number) {
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function TopBar() {
  const hud = useStore((s) => s.hud);
  const paused = useStore((s) => s.paused);
  const set = useStore((s) => s.set);
  if (!hud) return <div className="topbar"><span className="brand">EVOLUTION</span></div>;
  const lab = hud.mode === 'lab';
  return (
    <div className="topbar">
      <span className="brand">EVOLUTION</span>
      <button className="exp tip down" data-tip={`Seed ${hud.seed}\nClick for experiment settings`} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }} onClick={() => set({ panel: 'laboratory' })}>
        <span className="muted">{lab ? 'Laboratory' : 'Experiment'}</span><b>{hud.name}</b>
      </button>
      <span className="spacer" />
      {lab && hud.lab ? (
        <>
          <span className="stat tip down" data-tip="Generation of the trial: each one tests every individual, then breeds the best"><span className="k">Trial gen</span><span className="mono">{String(hud.lab.generation).padStart(3, '0')}</span></span>
          <span className="stat opt tip down" data-tip="Time left in this generation's trial"><span className="k">Eval</span><span className="mono">{hud.lab.timeLeft.toFixed(1)}s</span></span>
          <span className="stat opt tip down" data-tip="Best score so far (the objective is set in Laboratory → Trial)"><span className="k">Best</span><span className="mono">{isFinite(hud.lab.bestEver) ? hud.lab.bestEver.toFixed(1) : '—'}</span></span>
        </>
      ) : (
        <>
          <span className="stat tip down" data-tip="Highest generation among living organisms (mean in grey)"><span className="k">Gen</span><span className="mono">{String(hud.maxGen).padStart(3, '0')}</span><span className="mono muted" style={{ fontSize: 11 }}>{hud.meanGen.toFixed(1)}</span></span>
          <span className="stat opt tip down" data-tip="Living species: clusters of genetically similar organisms"><span className="k">Species</span><span className="mono">{hud.species}</span></span>
          <span className="stat opt tip down" data-tip={`Season and time of day (daylight ${(hud.daylight * 100).toFixed(0)}%). Plants grow less in winter, and vision is shorter at night.`}><span className="k">{hud.season}</span><span className="mono muted">{hud.daylight > 0.5 ? 'day' : 'night'}</span></span>
        </>
      )}
      <span className="stat tip down" data-tip="Simulated time since the experiment began (hours:minutes:seconds)"><span className="mono" style={{ fontSize: 12.5 }}>{fmtTime(hud.time)}</span></span>
      <span className={`live ${paused ? 'paused' : ''} ${lab ? 'lab' : ''}`}><i />{paused ? 'PAUSED' : lab ? 'TRIAL' : 'LIVE'}</span>
    </div>
  );
}

export const TOOLS: { id: Tool; icon: keyof typeof Icon; name: string; tip: string }[] = [
  { id: 'inspect', icon: 'inspect', name: 'Inspect', tip: 'Inspect · click an organism to see its body, brain and energy; drag to pan' },
  { id: 'resource', icon: 'resource', name: 'Plant brush', tip: 'Plant brush · drag to add (or remove) plant food' },
  { id: 'terrain', icon: 'terrain', name: 'Terrain brush', tip: 'Terrain brush · drag to place or erase rocks, or make ground harder to move through' },
  { id: 'temperature', icon: 'temperature', name: 'Temperature brush', tip: 'Temperature brush · drag to warm or cool an area' },
  { id: 'organism', icon: 'organism', name: 'Add organisms', tip: 'Add organisms · click to place random, cloned or saved organisms' },
  { id: 'select', icon: 'select', name: 'Compare region', tip: 'Compare region · drag a box to summarise the organisms inside it' },
  { id: 'measure', icon: 'measure', name: 'Measure', tip: 'Measure · drag to measure a distance and the food and crowding around a point' },
  { id: 'event', icon: 'event', name: 'Events', tip: 'Events · trigger a drought, heatwave, bloom, flood and more' },
];

export const PANELS: { id: Exclude<Panel, null>; icon: keyof typeof Icon; name: string; tip: string }[] = [
  { id: 'analytics', icon: 'analytics', name: 'Observation', tip: 'Observation · charts of population, bodies, environment, genes and deaths' },
  { id: 'history', icon: 'history', name: 'Evolutionary history', tip: 'Evolutionary history · family tree, clusters and how bodies changed' },
  { id: 'laboratory', icon: 'lab', name: 'Laboratory', tip: 'Laboratory · rules of the experiment, timeline, save and export' },
  { id: 'specimens', icon: 'specimens', name: 'Hall of specimens', tip: 'Hall of specimens · organisms you saved, to study or reintroduce' },
];

export function Toolbar() {
  const tool = useStore((s) => s.tool);
  const panel = useStore((s) => s.panel);
  const set = useStore((s) => s.set);
  return (
    <div className="toolbar">
      {TOOLS.map((t) => (
        <button key={t.id} className={`ibtn tip ${tool === t.id ? 'on' : ''}`} data-tip={t.tip} aria-label={t.tip} aria-pressed={tool === t.id} onClick={() => set({ tool: tool === t.id && t.id !== 'inspect' ? 'inspect' : t.id })}>{Icon[t.icon]}</button>
      ))}
      <div className="sep" />
      {PANELS.map((p) => (
        <button key={p.id} className={`ibtn tip ${panel === p.id ? 'on' : ''}`} data-tip={p.tip} aria-label={p.tip} aria-expanded={panel === p.id} onClick={() => set({ panel: panel === p.id ? null : p.id })}>{Icon[p.icon]}</button>
      ))}
      <div className="grow" />
      <button className={`ibtn tip ${panel === 'experiment' ? 'on' : ''}`} data-tip="New experiment" aria-label="New experiment" aria-expanded={panel === 'experiment'} onClick={() => set({ panel: panel === 'experiment' ? null : 'experiment' })}>{Icon.experiment}</button>
      <button className={`ibtn tip ${panel === 'help' ? 'on' : ''}`} data-tip="Controls & model notes" aria-label="Controls and model notes" aria-expanded={panel === 'help'} onClick={() => set({ panel: panel === 'help' ? null : 'help' })}>{Icon.help}</button>
    </div>
  );
}

function Range({ label, value, min, max, step, onChange, fmt }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <div className="field">
      <span className="k">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <span className="v">{fmt ? fmt(value) : value}</span>
    </div>
  );
}

export function ToolPopover() {
  const tool = useStore((s) => s.tool);
  const o = useStore((s) => s.toolOpts);
  const setO = useStore((s) => s.setToolOpts);
  const clip = useStore((s) => s.clipboardGenome);
  const selectedId = useStore((s) => s.selectedId);
  const idx = TOOLS.findIndex((t) => t.id === tool);
  if (tool === 'inspect') return null;
  const top = 50 + idx * 36;
  const Seg = <T extends string>({ value, opts, onChange }: { value: T; opts: [T, string][]; onChange: (v: T) => void }) => (
    <div className="seg" style={{ marginBottom: 6 }}>{opts.map(([k, l]) => <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>
  );
  return (
    <div className="tool-popover" style={{ top }}>
      {tool === 'resource' && <>
        <div className="title">Resource brush</div>
        <Seg value={o.resourceMode} opts={[['add', 'Add'], ['remove', 'Remove']]} onChange={(v) => setO({ resourceMode: v })} />
        <Range label="Radius" value={o.radius} min={10} max={240} step={5} onChange={(v) => setO({ radius: v })} />
        <Range label="Quantity" value={o.amount} min={5} max={300} step={5} onChange={(v) => setO({ amount: v })} />
        <Range label="Falloff" value={o.falloff} min={0} max={3} step={0.1} onChange={(v) => setO({ falloff: v })} fmt={(v) => v.toFixed(1)} />
        <div className="note">Plant biomass added per stroke. All strokes are logged as interventions.</div>
      </>}
      {tool === 'terrain' && <>
        <div className="title">Terrain brush</div>
        <Seg value={o.terrainMode} opts={[['rock', 'Obstacle'], ['erase', 'Erase'], ['dense', 'Dense']]} onChange={(v) => setO({ terrainMode: v })} />
        <Range label="Radius" value={o.radius} min={10} max={200} step={5} onChange={(v) => setO({ radius: v })} />
        <div className="note">Obstacles block movement and vision. "Dense" raises terrain resistance (drag) locally.</div>
      </>}
      {tool === 'temperature' && <>
        <div className="title">Temperature brush</div>
        <Seg value={o.tempMode} opts={[['heat', 'Heat'], ['cold', 'Cool']]} onChange={(v) => setO({ tempMode: v })} />
        <Range label="Radius" value={o.radius} min={10} max={300} step={5} onChange={(v) => setO({ radius: v })} />
        <Range label="Strength" value={o.amount} min={5} max={200} step={5} onChange={(v) => setO({ amount: v })} />
        <div className="note">Local offsets relax back over several minutes. Use the ecological overlay (key 5) to see temperature.</div>
      </>}
      {tool === 'organism' && <>
        <div className="title">Spawn organisms</div>
        <Seg value={o.spawnKind} opts={[['random', 'Random'], ['clone', 'Clone'], ['specimen', 'Specimen']]} onChange={(v) => setO({ spawnKind: v })} />
        {o.spawnKind === 'random' && (
          <div className="field"><span className="k">Body plan</span>
            <select value={o.spawnArch} onChange={(e) => setO({ spawnArch: e.target.value })} style={{ gridColumn: '2 / 4' }}>
              <option value="any">Any</option>
              {ARCHITECTURES.map((a) => <option key={a} value={a}>{a[0].toUpperCase() + a.slice(1)}</option>)}
            </select>
          </div>
        )}
        {o.spawnKind === 'clone' && <div className="note" style={{ marginBottom: 6 }}>{selectedId ? 'Clones the selected organism (exact genome copy).' : 'Select an organism first.'}</div>}
        {o.spawnKind === 'specimen' && <div className="note" style={{ marginBottom: 6 }}>{clip ? `Specimen ready (${clip.segments.length} segments).` : 'Pick a specimen in the hall of specimens.'}</div>}
        <Range label="Count" value={o.spawnCount} min={1} max={20} step={1} onChange={(v) => setO({ spawnCount: v })} />
        <div className="note">Click in the world to place. Manually introduced organisms are marked in the history.</div>
      </>}
      {tool === 'select' && <><div className="title">Region selection</div><div className="note">Drag a rectangle to summarise and compare the organisms inside it.</div></>}
      {tool === 'measure' && <><div className="title">Measure</div><div className="note">Drag from a point: shows distance, plus resource and population density within that radius.</div></>}
      {tool === 'event' && <>
        <div className="title">Environmental event</div>
        <select value={o.event} onChange={(e) => setO({ event: e.target.value as EventType })} style={{ width: '100%', marginBottom: 8 }}>
          {(Object.keys(EVENT_INFO) as EventType[]).map((k) => <option key={k} value={k}>{EVENT_INFO[k].label}{EVENT_INFO[k].local ? ' (local)' : ''}</option>)}
        </select>
        <div className="note">{EVENT_INFO[o.event].description} {EVENT_INFO[o.event].local ? 'Click to apply at a location.' : 'Click anywhere to apply globally.'}{EVENT_INFO[o.event].duration ? ` Lasts ${EVENT_INFO[o.event].duration}s.` : ''}</div>
      </>}
    </div>
  );
}

export const OVERLAYS: { id: Overlay; label: string; key: string; desc: string }[] = [
  { id: 'natural', label: 'Natural', key: '1', desc: 'Natural colours: each lineage keeps its own body colour' },
  { id: 'energy', label: 'Energy', key: '2', desc: 'Colours organisms by stored energy, from starving (red) to full (green)' },
  { id: 'genetic', label: 'Genetic', key: '3', desc: 'Colours organisms by genetic cluster (species): same colour, close relatives' },
  { id: 'physical', label: 'Physical', key: '4', desc: 'Shows joint forces and touch: how each body is pushing itself along' },
  { id: 'ecological', label: 'Ecological', key: '5', desc: 'Maps a field of the world: plants, temperature, toxicity, moisture and more' },
  { id: 'neural', label: 'Neural', key: '6', desc: 'Lights up each brain: brighter nucleus, more neural activity' },
  { id: 'lineage', label: 'Lineage', key: '7', desc: 'Highlights the selected organism\'s ancestors and descendants' },
  { id: 'trail', label: 'Trail', key: '8', desc: 'Draws the recent path of every organism' },
];

const ECO_LEGEND: Record<string, { title: string; stops: [string, string][] }> = {
  plant: { title: 'Plant density', stops: [['rgba(215,165,104,0.8)', 'grazed bare'], ['rgba(200,221,118,0.35)', 'sparse'], ['rgba(200,221,118,0.9)', 'lush']] },
  temperature: { title: 'Temperature', stops: [['rgb(110,160,205)', 'cold'], ['rgba(255,255,255,0.12)', 'mild'], ['rgb(215,140,104)', 'hot']] },
  toxicity: { title: 'Toxicity', stops: [['rgba(175,168,96,0.2)', 'clean'], ['rgb(175,168,96)', 'toxic']] },
  moisture: { title: 'Moisture', stops: [['rgba(80,140,170,0.2)', 'dry'], ['rgb(80,140,170)', 'wet']] },
  resistance: { title: 'Terrain resistance', stops: [['rgba(200,170,120,0.2)', 'easy going'], ['rgb(200,170,120)', 'hard going']] },
  scent: { title: 'Signal chemical', stops: [['rgba(170,160,238,0.2)', 'none'], ['rgb(170,160,238)', 'strong']] },
  carrion: { title: 'Carrion', stops: [['rgba(201,106,114,0.2)', 'none'], ['rgb(201,106,114)', 'plenty']] },
};

/** Small key above the bottom bar explaining what the active view's colours mean. */
export function OverlayLegend() {
  const overlay = useStore((s) => s.overlay);
  const eco = useStore((s) => s.ecoField);
  const selectedId = useStore((s) => s.selectedId);
  if (overlay === 'natural') return null;
  const info = OVERLAYS.find((o) => o.id === overlay)!;
  const sw = (c: string, l: string) => <span key={l}><i style={{ background: c }} />{l}</span>;
  let body: React.ReactNode = null;
  if (overlay === 'energy') body = <div className="ramp"><i style={{ background: 'linear-gradient(90deg, hsl(355,45%,60%), hsl(35,58%,63%), hsl(72,60%,66%))' }} /><span>starving</span><span>full</span></div>;
  else if (overlay === 'physical') body = <div className="legend">{sw('rgb(139,184,174)', 'pushing one way')}{sw('rgb(201,106,114)', 'the other way')}{sw('rgb(215,165,104)', 'touching')}</div>;
  else if (overlay === 'neural') body = <div className="legend">{sw('rgba(170,160,238,0.35)', 'quiet')}{sw('rgb(170,160,238)', 'busy brain')}</div>;
  else if (overlay === 'ecological') { const e = ECO_LEGEND[eco] ?? ECO_LEGEND.plant; body = <div className="legend">{e.stops.map(([c, l]) => sw(c, l))}</div>; }
  else if (overlay === 'lineage') body = <div className="note">{selectedId ? 'Others are dimmed.' : 'Select an organism to see its family.'}</div>;
  return (
    <div className="overlay-legend" role="note">
      <div className="t"><b>{info.label} view</b> <span className="muted mono">key {info.key}</span></div>
      <div className="d">{overlay === 'ecological' ? `Showing ${(ECO_LEGEND[eco] ?? ECO_LEGEND.plant).title.toLowerCase()} (choose the field above).` : info.desc + '.'}</div>
      {body}
    </div>
  );
}

export function BottomBar() {
  const hud = useStore((s) => s.hud);
  const paused = useStore((s) => s.paused);
  const branch = useStore((s) => s.branch);
  const speed = useStore((s) => s.speed);
  const overlay = useStore((s) => s.overlay);
  const eco = useStore((s) => s.ecoField);
  const set = useStore((s) => s.set);
  const behind = hud && !paused && speed > 0 && hud.achievedSpeed < speed * 0.85;
  return (
    <div className="bottombar">
      <button className="play tip up" data-tip="Play / pause (Space)" onClick={togglePause}>{paused ? Icon.play : Icon.pause}</button>
      <div className="speeds">
        {SPEEDS.map((s) => (
          <button key={s} className={`sbtn tip up ${speed === s ? 'on' : ''}`} onClick={() => setSpeed(s)} data-tip={s < 0 ? 'As fast as this device can simulate' : `Run at ${speedLabel(s)} real time (+ / − keys)`}>{speedLabel(s)}</button>
        ))}
      </div>
      {hud && !paused && (
        <span className={`bstat mono tip up ${behind ? 'warn' : ''}`} data-tip={behind ? 'Achieved speed is below the requested speed: the simulation is computing as fast as this device allows (fixed 1/60 s steps, never larger)' : 'Achieved simulation speed (fixed 1/60 s steps per real second ÷ 60)'} style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
          {hud.achievedSpeed.toFixed(hud.achievedSpeed < 10 ? 2 : 1)}×{behind ? ' ▾' : ''}
        </span>
      )}
      <span style={{ flex: 1 }} />
      {hud && <>
        <span className="bstat tip up" data-tip={hud.capBlocked ? 'Population ceiling reached: reproduction is being delayed (computational limit, not natural selection)' : 'Living organisms'}>
          Population <b className="mono">{hud.population}</b>{hud.capBlocked && <span className="warn mono" style={{ fontSize: 10 }}>CAP</span>}
        </span>
        <span className="bstat">Energy <b className="mono">{(hud.energyAvg * 100).toFixed(0)}%</b><span className="bar"><i style={{ width: `${hud.energyAvg * 100}%` }} /></span></span>
        {branch && (
          <span className="bstat tip up" data-tip={`${branch.label} runs unchanged in the background at the same simulated time (uses a second CPU core). Compare in Observation. Click to stop it.`}>
            <button className="chip" onClick={() => { stopBranch(); useStore.getState().toast('Branch A stopped'); }} style={{ height: 22, whiteSpace: 'nowrap' }}>
              Branch A <b className="mono">{branch.population}</b><span className="muted mono" style={{ fontSize: 10 }}>{Math.abs(branch.time - hud.time) > 2 ? `${Math.round(hud.time - branch.time)}s behind` : 'in step'}</span> ×
            </button>
          </span>
        )}
      </>}
      <span style={{ flex: 1 }} />
      <div className="overlays">
        {OVERLAYS.map((o) => (
          <button key={o.id} className={`obtn tip up ${overlay === o.id ? 'on' : ''}`} data-tip={`${o.desc} (key ${o.key})`} onClick={() => set({ overlay: o.id })}>{o.label}</button>
        ))}
      </div>
      {overlay === 'ecological' && (
        // floats above the bar so it never pushes the bar's buttons off-screen
        <select className="eco-field" value={eco} onChange={(e) => set({ ecoField: e.target.value as never })} title="Field shown by the ecological overlay">
          <option value="plant">Plant density</option>
          <option value="temperature">Temperature</option>
          <option value="toxicity">Toxicity</option>
          <option value="moisture">Moisture</option>
          <option value="resistance">Terrain resistance</option>
          <option value="scent">Signal chemical</option>
          <option value="carrion">Carrion</option>
        </select>
      )}
      <SoundToggle />
      <button className="ibtn tip up" data-tip="Reset view (R)" aria-label="Reset view" onClick={() => view.cam.overview()}>{Icon.focus}</button>
      <button className="ibtn tip up" data-tip="Observation mode (H)" aria-label="Observation mode" onClick={() => set({ observation: true, uiHidden: true })}>{Icon.eye}</button>
    </div>
  );
}

function SoundToggle() {
  const [on, setOn] = useState(soundscape.on);
  const toggle = async () => {
    if (on) { soundscape.disable(); setOn(false); return; }
    try { await soundscape.enable(); setOn(true); } catch { useStore.getState().toast('Audio is not available in this browser', 'error'); }
  };
  return (
    <button className={`ibtn tip up ${on ? 'on' : ''}`} onClick={toggle} aria-label="Ecosystem sound" aria-pressed={on}
      data-tip={on ? 'Ecosystem sound on: drone follows temperature, resources and population; soft tones mark real births and deaths. Click to mute.' : 'Ecosystem sound (off). A quiet soundscape driven by the simulation.'}>
      {on ? Icon.sound : Icon.mute}
    </button>
  );
}

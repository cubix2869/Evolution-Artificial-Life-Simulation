import { soundscape } from './audio';
import { useCallback, useEffect, useState } from 'react';
import { client } from './client';
import { useStore, SPEEDS, Overlay } from './store';
import { WorldView, view, RegionResult, MeasureResult } from './ui/WorldView';
import { TopBar, Toolbar, BottomBar, ToolPopover, OverlayLegend } from './ui/Shell';
import { Inspector } from './ui/Inspector';
import { Drawers } from './ui/Drawers';
import { Intro } from './ui/Intro';
import { select, setSpeed, togglePause, saveExperiment } from './actions';
import { specimenCode } from './sim/genome';

export function App() {
  const phase = useStore((s) => s.phase);
  const selectedId = useStore((s) => s.selectedId);
  const uiHidden = useStore((s) => s.uiHidden);
  const observation = useStore((s) => s.observation);
  const obsReason = useStore((s) => s.observationReason);
  const toasts = useStore((s) => s.toasts);
  const diagnostics = useStore((s) => s.diagnostics);
  const [region, setRegion] = useState<RegionResult | null>(null);
  const [measure, setMeasure] = useState<MeasureResult | null>(null);
  const onRegion = useCallback((r: RegionResult | null) => setRegion(r), []);
  const onMeasure = useCallback((m: MeasureResult | null) => setMeasure(m), []);

  // wire worker -> store
  useEffect(() => {
    const c = client();
    let lastHud = 0;
    let seenInnovations = -1; // -1: not yet known for this experiment
    c.onHud = (h) => {
      const now = performance.now();
      const n = h.innovation?.n ?? 0;
      if (seenInnovations < 0 || n < seenInnovations) seenInnovations = n; // first HUD after a load: don't replay old notices
      else if (n > seenInnovations) { seenInnovations = n; if (h.innovation) useStore.getState().toast(h.innovation.text); }
      if (now - lastHud > 120) { lastHud = now; useStore.setState({ hud: h }); soundscape.update(h, useStore.getState().paused); }
    };
    c.onDetail = (d) => {
      const st = useStore.getState();
      if (d.id !== st.selectedId) return;
      const patch: Record<string, unknown> = { detail: d };
      if (d.genome) { patch.detailGenome = d.genome; patch.detailParent = d.parentGenome ?? null; patch.similarity = d.similarityToParent ?? null; }
      if (st.detail?.alive && d.alive === false && st.follow) { patch.follow = false; st.toast(`${specimenCode(d.id)} has died${d.cause ? ` (${d.cause.toLowerCase()})` : ''}. Specimen record preserved.`); }
      if (d.alive === false && !d.code) { patch.detail = st.detail ? { ...st.detail, alive: false } : null; }
      useStore.setState(patch);
    };
    c.onReady = (s) => { seenInnovations = -1; useStore.setState({ settings: s, hud: null }); };
    c.onError = (m) => useStore.getState().toast(m, 'error');
  }, []);

  // autosave (bounded: one rolling autosave per experiment)
  useEffect(() => {
    const t = setInterval(() => {
      const st = useStore.getState();
      if (st.phase !== 'app' || st.paused || !st.hud || st.hud.time < 20) return;
      saveExperiment(undefined, true).catch(() => {});
    }, 90000);
    return () => clearInterval(t);
  }, []);

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const st = useStore.getState();
      if (st.phase !== 'app') return;
      const k = e.key;
      if (k === ' ') { e.preventDefault(); togglePause(); }
      else if (k === '+' || k === '=') { const i = SPEEDS.indexOf(st.speed); setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, i + 1)]); }
      else if (k === '-' || k === '_') { const i = SPEEDS.indexOf(st.speed); setSpeed(SPEEDS[Math.max(0, i - 1)]); }
      else if (k === 'f' || k === 'F') { if (st.selectedId) { st.set({ follow: true }); const r = view.renderer?.selectedRoot; if (r) view.cam.focus(r.x, r.y, Math.max(view.cam.tzoom, 2.5)); } }
      else if (k === 'Escape') {
        if (st.observation || st.uiHidden) st.set({ observation: false, uiHidden: false });
        else if (st.panel) st.set({ panel: null });
        else if (st.tool !== 'inspect') st.set({ tool: 'inspect' });
        else select(0);
        setRegion(null); setMeasure(null);
      }
      else if (k === 'r' || k === 'R') { st.set({ follow: false }); view.cam.overview(); }
      else if (k === 'Tab') { e.preventDefault(); st.set({ uiHidden: !st.uiHidden }); }
      else if (k === 'h' || k === 'H') { st.set({ observation: !st.observation, uiHidden: !st.observation }); }
      else if (k === '`') st.set({ diagnostics: !st.diagnostics });
      else if (/^[1-8]$/.test(k)) {
        const map: Overlay[] = ['natural', 'energy', 'genetic', 'physical', 'ecological', 'neural', 'lineage', 'trail'];
        st.set({ overlay: map[+k - 1] });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const cls = ['app', uiHidden || phase === 'intro' ? 'hidden-ui' : '', selectedId ? 'inspector-open' : ''].join(' ');
  return (
    <div className={cls}>
      <WorldView onRegion={onRegion} onMeasure={onMeasure} />
      {phase === 'intro' && <Intro />}
      {phase === 'app' && (
        <>
          <TopBar />
          <Toolbar />
          <ToolPopover />
          <BottomBar />
          {!uiHidden && <OverlayLegend />}
          <Inspector />
          <Drawers />
          {region && !uiHidden && <RegionCard r={region} onClose={() => { setRegion(null); if (view.renderer) view.renderer.cursor = null; }} />}
          {measure && !uiHidden && <MeasureCard m={measure} onClose={() => { setMeasure(null); if (view.renderer) view.renderer.cursor = null; }} />}
          {diagnostics && !uiHidden && <Diagnostics />}
          {observation && <div className="observe-cap">Observation mode{obsReason ? <> · <span className="mono">{obsReason}</span></> : null}<span className="muted"> · Esc to exit</span></div>}
          <Onboarding />
          {!uiHidden && !observation && <WelcomeHint />}
        </>
      )}
      <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </div>
  );
}

function RegionCard({ r, onClose }: { r: RegionResult; onClose: () => void }) {
  return (
    <div className="hint" style={{ flexDirection: 'column', alignItems: 'stretch', minWidth: 300 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>Region · {r.count} organisms</b><button className="chip" onClick={onClose}>Close</button></div>
      {r.count > 0 && (
        <div className="rows" style={{ fontSize: 11.5, rowGap: 3 }}>
          <span className="k">Mean energy</span><span className="v">{(r.meanEnergy * 100).toFixed(0)}%</span>
          <span className="k">Mean mass · segments</span><span className="v">{r.meanMass.toFixed(2)} · {r.meanSegments.toFixed(1)}</span>
          <span className="k">Mean speed</span><span className="v">{r.meanSpeed.toFixed(1)} u/s</span>
          <span className="k">Mean generation · age</span><span className="v">{r.meanGen.toFixed(1)} · {r.meanAge.toFixed(0)} s</span>
          <span className="k">Mean carnivory</span><span className="v">{r.meanDiet.toFixed(2)}</span>
          <span className="k">Mean connections</span><span className="v">{r.meanConnections.toFixed(0)}</span>
        </div>
      )}
      <div className="legend">{r.species.slice(0, 8).map((s) => <span key={s.id}><i style={{ background: `hsl(${s.hue},32%,64%)` }} />{s.name} <span className="mono">{s.n}</span></span>)}</div>
    </div>
  );
}

function MeasureCard({ m, onClose }: { m: MeasureResult; onClose: () => void }) {
  return (
    <div className="hint" style={{ flexDirection: 'column', alignItems: 'stretch', minWidth: 280 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>Measurement</b><button className="chip" onClick={onClose}>Close</button></div>
      <div className="rows" style={{ fontSize: 11.5, rowGap: 3 }}>
        <span className="k">Distance</span><span className="v">{m.length.toFixed(1)} u</span>
        <span className="k">Area (radius)</span><span className="v">{(m.area / 1000).toFixed(1)}k u²</span>
        <span className="k">Plant density</span><span className="v">{m.plantDensity.toFixed(2)} E/1000u²</span>
        <span className="k">Population in radius</span><span className="v">{m.population} ({m.popDensity.toFixed(2)}/10⁵u²)</span>
        <span className="k">Mean temperature</span><span className="v">{m.meanTemp.toFixed(2)}</span>
        <span className="k">Mean toxicity · resistance</span><span className="v">{m.meanTox.toFixed(2)} · {m.meanResist.toFixed(2)}</span>
      </div>
    </div>
  );
}

function Diagnostics() {
  const hud = useStore((s) => s.hud);
  const [fps, setFps] = useState(0);
  const [mem, setMem] = useState<string>('n/a');
  const [extra, setExtra] = useState<{ records: number; historyPoints: number; historyInterval: number } | null>(null);
  useEffect(() => {
    let frames = 0, raf = 0;
    let t0 = performance.now();
    const loop = () => { frames++; const now = performance.now(); if (now - t0 > 1000) { setFps((frames * 1000) / (now - t0)); frames = 0; t0 = now; const pm = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory; if (pm) setMem(`${(pm.usedJSHeapSize / 1048576).toFixed(0)} MB (main)`); client().request<typeof extra>({ type: 'request', what: 'diagnostics' }).then(setExtra); } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  if (!hud) return null;
  return (
    <div className="diag">
      <div className="label" style={{ marginBottom: 6 }}>Diagnostics</div>
      <div className="rows">
        <span className="k">Render FPS</span><span className="v">{fps.toFixed(0)}</span>
        <span className="k">Sim steps / s</span><span className="v">{hud.stepsPerSec}</span>
        <span className="k">Achieved speed</span><span className="v">{hud.achievedSpeed.toFixed(2)}×</span>
        <span className="k">Physics / step</span><span className="v">{hud.physMs.toFixed(2)} ms</span>
        <span className="k">Neural / tick</span><span className="v">{hud.neuralMs.toFixed(2)} ms</span>
        <span className="k">Active organisms</span><span className="v">{hud.population}</span>
        <span className="k">Active rigid bodies</span><span className="v">{hud.bodies}</span>
        <span className="k">Lineage records</span><span className="v">{extra?.records ?? '—'}</span>
        <span className="k">History points</span><span className="v">{extra ? `${extra.historyPoints} @${extra.historyInterval}s` : '—'}</span>
        <span className="k">Memory</span><span className="v">{mem}</span>
      </div>
    </div>
  );
}

/** One-time orientation card after the intro: where things are and what to try first. */
function WelcomeHint() {
  const step = useStore((s) => s.onboardingStep);
  const set = useStore((s) => s.set);
  const [open, setOpen] = useState(() => !localStorage.getItem('evolution.hinted'));
  useEffect(() => {
    if (!open || step) return;
    const t = setTimeout(() => { setOpen(false); localStorage.setItem('evolution.hinted', '1'); }, 45000);
    return () => clearTimeout(t);
  }, [open, step]);
  if (!open || step) return null;
  const close = () => { setOpen(false); localStorage.setItem('evolution.hinted', '1'); };
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return (
    <div className="welcome" role="note">
      <div className="t">Getting around</div>
      <ul>
        <li><b>Click any organism</b> to see its body, brain and energy. Press F to follow it.</li>
        <li><b>Left bar:</b> tools that change the world (plants, rocks, heat, events), then panels for charts, family trees and the experiment's rules.</li>
        <li><b>Bottom bar:</b> speed, and views that recolour the world by energy, species, brain activity and more.</li>
        <li>{touch ? 'Pinch to zoom, drag to pan. The ? button at the bottom of the left bar opens a full guide.' : 'Scroll to zoom, drag to pan. Hover over any button for what it does.'}</li>
      </ul>
      <div className="row">
        <button className="chip" onClick={() => { close(); set({ panel: 'help' }); }}>Full guide</button>
        <button className="chip on" onClick={close}>Got it</button>
      </div>
    </div>
  );
}

function Onboarding() {
  const step = useStore((s) => s.onboardingStep);
  const set = useStore((s) => s.set);
  const selectedId = useStore((s) => s.selectedId);
  if (!step || !selectedId) return null;
  const steps = [
    null,
    { tab: 'overview', text: <><b>Energy.</b> Every organism burns energy to live and move, and gains it only by feeding. Reproduction spends it.</> },
    { tab: 'anatomy', text: <><b>Body.</b> Segments and motorised joints, built from its genome. Movement comes only from pushing against the ground.</> },
    { tab: 'brain', text: <><b>Neural network.</b> Its senses feed a small recurrent network that drives the joints. Nothing here was programmed to "seek food".</> },
    { tab: 'genome', text: <><b>Ancestry.</b> Its genome was inherited with mutations. Open the history panel to follow its lineage.</> },
  ] as const;
  const s = steps[step];
  if (!s) return null;
  const next = () => {
    if (step >= 4) { set({ onboardingStep: 0 }); localStorage.setItem('evolution.onboarded', '1'); return; }
    set({ onboardingStep: step + 1, inspectorTab: steps[step + 1]!.tab as never });
  };
  return (
    <div className="onboard">
      {s.text}
      <div className="row">
        <span className="mono muted">{step}/4</span>
        <span style={{ display: 'flex', gap: 6 }}>
          <button className="chip" onClick={() => { set({ onboardingStep: 0 }); localStorage.setItem('evolution.onboarded', '1'); }}>Skip</button>
          <button className="chip on" onClick={next}>{step >= 4 ? 'Explore' : 'Next'}</button>
        </span>
      </div>
    </div>
  );
}

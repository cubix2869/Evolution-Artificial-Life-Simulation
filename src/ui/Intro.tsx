import { useEffect, useRef, useState } from 'react';
import { client } from '../client';
import { useStore } from '../store';
import { view } from './WorldView';
import { latestSave, SaveMeta } from '../persistence/db';
import { loadExperimentFromSave, newExperiment, select, setPaused, startPreset } from '../actions';
import { getPreset } from '../sim/config';
import { CF, CS, SF, SS } from '../sim/protocol';

/**
 * Short cinematic opening using the real simulation: a single organism at
 * high magnification, motionless, then its structure and neural activity
 * become visible, it moves, and the camera pulls back to reveal the world.
 */
/** Close-up zoom for the opening shot, reduced on small screens so the organism fits. */
const closeZoom = () => 7 * Math.min(1, Math.min(view.cam.viewW, view.cam.viewH) / 800);

export function Intro() {
  const [stage, setStage] = useState(0);
  const [save, setSave] = useState<SaveMeta | null>(null);
  const [skipNext, setSkipNext] = useState(localStorage.getItem('evolution.skipIntro') === '1');
  const repeat = !!localStorage.getItem('evolution.seenIntro');
  const focusId = useRef(0);
  const set = useStore((s) => s.set);

  useEffect(() => {
    latestSave().then(setSave);
    // repeat visitors who opted out go straight in
    if (localStorage.getItem('evolution.skipIntro') === '1') {
      latestSave().then((s) => {
        if (s) loadExperimentFromSave(s.id).then(() => enter(false, `Continuing ${s.name}`)).catch(() => { startPreset('genesis'); enter(false); });
        else { startPreset('genesis'); enter(false); }
      });
      return;
    }
    const c = client();
    const s = getPreset('genesis').build();
    s.seed = `genesis-${Math.floor(Math.random() * 1e6).toString(36)}`;
    newExperiment(s);
    setPaused(true);
    set({ overlay: 'physical', phase: 'intro' });
    const r = view.renderer;
    if (r) r.introMode = true;
    let t0 = performance.now();
    let raf = 0;
    const timeline = repeat ? 0.35 : 1;
    let snapped = false;
    const tick = () => {
      const t = (performance.now() - t0) / 1000 / timeline;
      // pick the organism closest to the world centre once frames exist
      if (!focusId.current && c.cur && c.cur.count) {
        const cr = c.cur.creatures, sg = c.cur.segments;
        const W = c.terrain?.W ?? 1800, H = c.terrain?.H ?? 1200;
        let best = 0, bd = Infinity;
        for (let i = 0; i < c.cur.count; i++) {
          const si = cr[i * CS + CF.segStart] * SS;
          const d = Math.hypot(sg[si + SF.x] - W / 2, sg[si + SF.y] - H / 2) - cr[i * CS + CF.segCount] * 6;
          if (d < bd) { bd = d; best = cr[i * CS + CF.id]; }
        }
        focusId.current = best;
        select(best);
        useStore.setState({ follow: true });
        view.cam.tzoom = closeZoom(); view.cam.zoom = closeZoom();
        t0 = performance.now();
      }
      if (focusId.current) {
        // keep the chosen organism centred until the pull-back begins
        const root = view.renderer?.selectedRoot;
        if (root && t <= 2.6) { view.cam.focus(root.x, root.y); if (!snapped) { snapped = true; view.cam.x = root.x; view.cam.y = root.y; } }
        if (t > 1.1 && stage < 1) setStage(1);
        if (t > 1.6) { set({ overlay: 'neural' }); setPaused(false); }
        if (t > 2.6) { useStore.setState({ follow: false }); view.cam.tzoom = Math.max(view.cam.minZoom, closeZoom() * Math.exp(-(t - 2.6) * 0.9)); }
        if (t > 3.6 && stage < 2) setStage(2);
        if (t > 5.5) { view.cam.overview(); return; }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enter = (onboard: boolean, msg?: string) => {
    localStorage.setItem('evolution.seenIntro', '1');
    if (view.renderer) view.renderer.introMode = false;
    const firstTime = onboard && !localStorage.getItem('evolution.onboarded');
    useStore.setState({ phase: 'app', overlay: 'natural', follow: false });
    setPaused(false);
    if (firstTime && focusId.current) {
      select(focusId.current);
      useStore.setState({ onboardingStep: 1, inspectorTab: 'overview', follow: true });
      view.cam.tzoom = 2.6;
    } else {
      select(0);
      view.cam.overview();
    }
    if (msg) useStore.getState().toast(msg);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement))) { e.preventDefault(); enter(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onSkip = (v: boolean) => { setSkipNext(v); localStorage.setItem('evolution.skipIntro', v ? '1' : '0'); };

  if (localStorage.getItem('evolution.skipIntro') === '1') return <div className="intro-veil" style={{ opacity: 1 }} />;

  return (
    <>
      <div className="intro-veil" style={{ opacity: stage === 0 ? 0.82 : 0 }} />
      <div className="intro-backdrop" style={{ opacity: stage >= 2 ? 1 : 0 }} />
      <div className="intro">
        <div className="intro-title" style={{ opacity: stage >= 2 ? 1 : 0, transform: stage >= 2 ? 'none' : 'translateY(6px)' }}>
          <h1>EVOLUTION</h1>
          <p>An experiment in emergent life.</p>
          {stage >= 2 && (
            <div className="intro-actions">
              <button onClick={() => enter(true)}><span>01</span>Begin experiment</button>
              <button disabled={!save} onClick={() => save && loadExperimentFromSave(save.id).then(() => enter(false, `Continuing ${save.name}`)).catch((e) => useStore.getState().toast(String(e.message ?? e), 'error'))} title={save ? `${save.name} · ${new Date(save.savedAt).toLocaleString()}` : 'No saved experiment yet'}>
                <span>02</span>Continue observation{save ? <span style={{ marginLeft: 8 }}>{save.name.toLowerCase()}</span> : null}
              </button>
              <button onClick={() => { startPreset('longwalk'); enter(false, 'Laboratory: The Long Walk'); }}><span>03</span>Open laboratory</button>
              {repeat && (
                <label className="check" style={{ marginTop: 18, fontSize: 11.5 }}>
                  <input type="checkbox" checked={skipNext} onChange={(e) => onSkip(e.target.checked)} /> Skip introduction next time
                </label>
              )}
            </div>
          )}
        </div>
      </div>
      <button className="intro-skip" onClick={() => enter(true)}>Skip <span className="kbd">Esc</span></button>
    </>
  );
}

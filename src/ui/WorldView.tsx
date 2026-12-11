import { useEffect, useRef, useState } from 'react';
import { client } from '../client';
import { Camera } from '../render/camera';
import { Renderer } from '../render/renderer';
import { useStore } from '../store';
import { select } from '../actions';
import { EVENT_INFO } from '../sim/world';

/** Shared handles so other components can drive the camera. */
export const view: { cam: Camera; renderer: Renderer | null } = { cam: new Camera(), renderer: null };
let shadeEl: HTMLElement | null = null;

export interface RegionResult { count: number; ids: number[]; species: { id: number; n: number; name: string; hue: number }[]; meanEnergy: number; meanMass: number; meanSegments: number; meanSpeed: number; meanGen: number; meanAge: number; meanDiet: number; meanConnections: number }
export interface MeasureResult { radius: number; area: number; plantDensity: number; plantTotal: number; population: number; popDensity: number; meanTemp: number; meanTox: number; meanResist: number; length: number }

export function WorldView({ onRegion, onMeasure }: { onRegion: (r: RegionResult | null) => void; onMeasure: (m: MeasureResult | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tool = useStore((s) => s.tool);
  const [cursorClass, setCursorClass] = useState('');

  useEffect(() => {
    const canvas = ref.current!;
    const c = client();
    const r = new Renderer(canvas, c, view.cam);
    view.renderer = r;
    r.shade = shadeEl;
    const onResize = () => r.resize(window.innerWidth, window.innerHeight);
    onResize();
    window.addEventListener('resize', onResize);
    let raf = 0;
    let last = performance.now();
    let worldKey = '';
    let lineageTimer = 0;
    let observeTimer = 0;
    const keys = new Set<string>();
    const loop = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const st = useStore.getState();
      // refit the camera whenever a different world arrives (new experiment, preset or loaded save)
      if (c.terrain) {
        const k = `${c.terrain.seed}|${c.terrain.W}x${c.terrain.H}`;
        if (k !== worldKey) { worldKey = k; view.cam.setWorld(c.terrain.W, c.terrain.H); view.cam.overview(true); }
      }
      // keyboard pan
      const kp = 600 * dt;
      if (keys.size) {
        let dx = 0, dy = 0;
        if (keys.has('arrowleft') || keys.has('a')) dx += kp;
        if (keys.has('arrowright') || keys.has('d')) dx -= kp;
        if (keys.has('arrowup') || keys.has('w')) dy += kp;
        if (keys.has('arrowdown') || keys.has('s')) dy -= kp;
        if (dx || dy) { view.cam.panBy(dx, dy); if (st.follow) useStore.setState({ follow: false }); }
      }
      if (st.follow && r.selectedRoot && !r.introMode) view.cam.focus(r.selectedRoot.x, r.selectedRoot.y);
      // lineage overlay data
      if (st.overlay === 'lineage' && st.selectedId && now - lineageTimer > 1500) {
        lineageTimer = now;
        c.request<{ nodes: { id: number; parentId: number }[]; focus: number; ancestorIds: number[] } | null>({ type: 'lineage', id: st.selectedId, depth: 30 }).then((d) => {
          if (!d) return;
          const kids = new Map<number, number[]>();
          for (const n of d.nodes) { const l = kids.get(n.parentId); if (l) l.push(n.id); else kids.set(n.parentId, [n.id]); }
          const set = new Set<number>(d.ancestorIds);
          const stack = [d.focus];
          while (stack.length) { const x = stack.pop()!; set.add(x); for (const k of kids.get(x) ?? []) stack.push(k); }
          r.lineageSet = set;
        });
      }
      // observation mode: periodically move to a genuinely interesting organism
      if (st.observation && now - observeTimer > 14000) {
        observeTimer = now;
        c.request<{ id: number; reason: string } | null>({ type: 'interestTarget' }).then((t) => {
          if (!t || !useStore.getState().observation) return;
          select(t.id);
          useStore.setState({ follow: true, observationReason: t.reason });
          view.cam.tzoom = 2.4;
        });
      }
      if (!st.observation) observeTimer = 0;
      r.draw(dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const kd = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      const k = e.key.toLowerCase();
      if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k) || (['w', 'a', 's', 'd'].includes(k) && !e.metaKey && !e.ctrlKey)) keys.add(k);
    };
    const ku = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', () => keys.clear());
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
    };
  }, []);

  useEffect(() => {
    setCursorClass(tool === 'inspect' ? '' : 'tool-brush');
    if (view.renderer) view.renderer.cursor = null;
  }, [tool]);

  // ---------------------------------------------------------------- input
  useEffect(() => {
    const canvas = ref.current!;
    const c = client();
    const pointers = new Map<number, { x: number; y: number }>();
    let down: { x: number; y: number; button: number; moved: boolean; t: number } | null = null;
    let pinchDist = 0;
    let lastPaint = 0;
    let strokeStarted = false;

    const local = (e: PointerEvent | WheelEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const paint = (wx: number, wy: number, first: boolean) => {
      const st = useStore.getState();
      const o = st.toolOpts;
      if (st.tool === 'resource') c.send({ type: 'paint', tool: o.resourceMode === 'add' ? 'resource' : 'clear', x: wx, y: wy, radius: o.radius, amount: o.amount, falloff: o.falloff, log: first });
      else if (st.tool === 'terrain') c.send({ type: 'paint', tool: o.terrainMode, x: wx, y: wy, radius: o.terrainMode === 'dense' ? o.radius : Math.max(8, o.radius * 0.5), amount: 0.4, falloff: 1, log: first });
      else if (st.tool === 'temperature') c.send({ type: 'paint', tool: o.tempMode, x: wx, y: wy, radius: o.radius, amount: o.amount / 200, falloff: 1, log: first });
    };

    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values());
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        down = null;
        return;
      }
      down = { x: p.x, y: p.y, button: e.button, moved: false, t: performance.now() };
      const st = useStore.getState();
      const w = view.cam.screenToWorld(p.x, p.y);
      if (e.button === 0 && ['resource', 'terrain', 'temperature'].includes(st.tool)) {
        paint(w.x, w.y, true);
        strokeStarted = true;
        lastPaint = performance.now();
      }
      if (e.button === 0 && view.renderer && (st.tool === 'select' || st.tool === 'measure')) {
        if (st.tool === 'select') view.renderer.cursor = { x: w.x, y: w.y, radius: 0, kind: 'select', drag: { x0: w.x, y0: w.y, x1: w.x, y1: w.y } };
        else view.renderer.cursor = { x: w.x, y: w.y, radius: 0, kind: 'measure', measure: { x0: w.x, y0: w.y, x1: w.x, y1: w.y } };
      }
    };

    const onMove = (e: PointerEvent) => {
      const p = local(e);
      const st = useStore.getState();
      const w = view.cam.screenToWorld(p.x, p.y);
      const r = view.renderer;
      if (r && ['resource', 'terrain', 'temperature', 'organism', 'event'].includes(st.tool)) {
        const rad = st.tool === 'organism' ? 0 : st.tool === 'event' ? (EVENT_INFO[st.toolOpts.event].local ? 160 : 0) : st.tool === 'terrain' && st.toolOpts.terrainMode !== 'dense' ? Math.max(8, st.toolOpts.radius * 0.5) : st.toolOpts.radius;
        r.cursor = { ...(r.cursor ?? {}), x: w.x, y: w.y, radius: rad, kind: st.tool };
      }
      if (!pointers.has(e.pointerId)) return;
      const prev = pointers.get(e.pointerId)!;
      pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values());
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist > 0) view.cam.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinchDist);
        pinchDist = d;
        return;
      }
      if (!down) return;
      if (Math.hypot(p.x - down.x, p.y - down.y) > 4) down.moved = true;
      const brush = ['resource', 'terrain', 'temperature'].includes(st.tool);
      const panning = down.button === 1 || down.button === 2 || (down.button === 0 && (st.tool === 'inspect' || st.tool === 'organism' || st.tool === 'event'));
      if (panning && down.moved) {
        view.cam.panBy(p.x - prev.x, p.y - prev.y);
        if (st.follow) useStore.setState({ follow: false });
        setCursorClass('tool-pan');
      } else if (brush && down.button === 0) {
        if (performance.now() - lastPaint > 50) { paint(w.x, w.y, !strokeStarted); strokeStarted = true; lastPaint = performance.now(); }
      } else if (r?.cursor?.drag && down.button === 0) {
        r.cursor.drag.x1 = w.x; r.cursor.drag.y1 = w.y;
      } else if (r?.cursor?.measure && down.button === 0) {
        r.cursor.measure.x1 = w.x; r.cursor.measure.y1 = w.y;
      }
    };

    const onUp = (e: PointerEvent) => {
      const p = local(e);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchDist = 0;
      const st = useStore.getState();
      const r = view.renderer;
      setCursorClass(st.tool === 'inspect' ? '' : 'tool-brush');
      if (!down) return;
      const w = view.cam.screenToWorld(p.x, p.y);
      if (down.button === 0 && !down.moved) {
        if (st.tool === 'inspect' || st.tool === 'select' || st.tool === 'measure') {
          c.request<number>({ type: 'pick', x: w.x, y: w.y, radius: 14 / Math.min(1.5, view.cam.zoom) + 4 }).then((id) => {
            select(id);
            if (id && useStore.getState().observation) useStore.setState({ observation: false });
          });
          if (r) r.cursor = null;
          onRegion(null); onMeasure(null);
        } else if (st.tool === 'organism') {
          const o = st.toolOpts;
          if (o.spawnKind === 'clone') {
            if (!st.selectedId) useStore.getState().toast('Select an organism first to clone it.', 'warn');
            else c.send({ type: 'spawn', kind: 'clone', x: w.x, y: w.y, sourceId: st.selectedId, count: o.spawnCount, label: 'clone' });
          } else if (o.spawnKind === 'specimen') {
            if (!st.clipboardGenome) useStore.getState().toast('Choose a specimen from the hall of specimens first.', 'warn');
            else c.send({ type: 'spawn', kind: 'genome', x: w.x, y: w.y, genome: st.clipboardGenome, count: o.spawnCount, label: 'saved specimen' });
          } else {
            c.send({ type: 'spawn', kind: 'random', x: w.x, y: w.y, arch: o.spawnArch === 'any' ? undefined : o.spawnArch, count: o.spawnCount, label: 'random organism' });
          }
        } else if (st.tool === 'event') {
          c.send({ type: 'event', event: st.toolOpts.event, x: w.x, y: w.y, radius: 160 });
          useStore.getState().toast(`${EVENT_INFO[st.toolOpts.event].label} triggered`);
        }
      } else if (down.button === 0 && down.moved) {
        if (st.tool === 'select' && r?.cursor?.drag) {
          const d = r.cursor.drag;
          c.request<RegionResult>({ type: 'region', x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1 }).then((res) => onRegion(res));
        } else if (st.tool === 'measure' && r?.cursor?.measure) {
          const m = r.cursor.measure;
          const len = Math.hypot(m.x1 - m.x0, m.y1 - m.y0);
          c.request<MeasureResult>({ type: 'measure', x: m.x0, y: m.y0, radius: Math.max(4, len) }).then((res) => res && onMeasure({ ...res, length: len }));
        }
      }
      strokeStarted = false;
      down = null;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016));
      view.cam.zoomAt(p.x, p.y, f);
    };
    const onLeave = () => { if (view.renderer && view.renderer.cursor && !view.renderer.cursor.drag && !view.renderer.cursor.measure) view.renderer.cursor = null; };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [onRegion, onMeasure]);

  return (
    <>
      <canvas ref={ref} className={`world ${cursorClass}`} role="img" aria-label="Simulated world: organisms, plants, water and rocks seen from above. Click an organism to inspect it." tabIndex={-1} />
      <div className="world-shade" ref={(el) => { if (view.renderer) view.renderer.shade = el; shadeEl = el; }} aria-hidden="true" />
      <div className="world-vignette" aria-hidden="true" />
    </>
  );
}

import type { SimClient } from '../client';
import { CF, CS, FLAG, SF, SS } from '../sim/protocol';
import { useStore } from '../store';
import { Camera } from './camera';
import { TerrainLayers } from './terrain';

const TAU = Math.PI * 2;

/** Lowest render pixel ratio the automatic quality may use: CSS resolution on high-DPI screens, a little below it otherwise. */
const minDpr = (native: number) => (native >= 1.5 ? 1 : native * 0.85);

export interface InterpSeg { x: number; y: number; a: number; len: number; rad: number; torque: number; touch: number }

export interface ToolCursor { x: number; y: number; radius: number; kind: string; drag?: { x0: number; y0: number; x1: number; y1: number } | null; measure?: { x0: number; y0: number; x1: number; y1: number } | null }

/**
 * Canvas2D renderer for the living world. Reads interpolated snapshots
 * straight from the worker client (never through React state).
 */
export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cam: Camera;
  client: SimClient;
  layers: TerrainLayers | null = null;
  dpr = 1;
  trails = new Map<number, { x: Float32Array; y: Float32Array; n: number; head: number; last: number }>();
  lineageSet: Set<number> = new Set();
  cursor: ToolCursor | null = null;
  /** Interpolated positions of the selected organism's segments. */
  selectedSegs: InterpSeg[] = [];
  selectedRoot: { x: number; y: number; a: number } | null = null;
  private lastFieldsVer: unknown = null;
  private lastFieldsVerId = 0;
  private lastOverlayKey = '';
  private time = 0;
  /** Camera intro sequence override. */
  introMode = false;
  private grainPat: CanvasPattern | null = null;

  constructor(canvas: HTMLCanvasElement, client: SimClient, cam: Camera) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.client = client;
    this.cam = cam;
  }

  /**
   * Render resolution as a fraction of the screen's pixel ratio. Lowered
   * automatically when frames take too long (filling a high-DPI screen is the
   * main cost of drawing) and raised again when there is headroom.
   */
  quality = 1;
  private cssW = 0;
  private cssH = 0;
  private frameEma = 16;
  private slowFor = 0;
  private fastFor = 0;
  /** Screen overlay for night-time dimming (a CSS layer, so it costs no canvas fill). */
  shade: HTMLElement | null = null;
  private shadeAlpha = -1;

  resize(w: number, h: number) {
    this.cssW = w; this.cssH = h;
    const native = Math.min(2, window.devicePixelRatio || 1);
    this.dpr = Math.max(minDpr(native), native * this.quality);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.cam.resize(w, h);
  }

  ensureLayers() {
    const t = this.client.terrain;
    if (!t) return;
    if (!this.layers) {
      this.layers = new TerrainLayers(t);
      this.cam.setWorld(t.W, t.H);
    } else if (this.layers.t !== t) {
      const newWorld = t.W !== this.layers.t.W || t.H !== this.layers.t.H || t.seed !== this.layers.t.seed;
      this.layers.update(t);
      if (newWorld) { this.cam.setWorld(t.W, t.H); this.trails.clear(); }
    }
    const f = this.client.fields;
    const st = useStore.getState();
    if (f && f !== this.lastFieldsVer) {
      this.lastFieldsVer = f;
      this.lastFieldsVerId++;
      this.layers.updateFields(f);
      if (st.overlay === 'ecological') this.layers.updateOverlay(st.ecoField, f);
      this.lastOverlayKey = st.ecoField;
    } else if (f && st.overlay === 'ecological' && this.lastOverlayKey !== st.ecoField) {
      this.layers.updateOverlay(st.ecoField, f);
      this.lastOverlayKey = st.ecoField;
    }
  }

  /** Adapt the render resolution to keep frames near 60 per second. */
  private lastFrameAt = 0;
  private adapt() {
    const now = performance.now();
    const dt = (now - this.lastFrameAt) / 1000;
    this.lastFrameAt = now;
    if (dt <= 0 || dt > 0.5) return; // tab switches and long stalls are not render cost
    this.frameEma += (dt * 1000 - this.frameEma) * 0.08;
    if (this.frameEma > 24) { this.slowFor += dt; this.fastFor = 0; } else if (this.frameEma < 17.5) { this.fastFor += dt; this.slowFor = 0; } else { this.slowFor = 0; this.fastFor = 0; }
    const native = Math.min(2, window.devicePixelRatio || 1);
    const floor = minDpr(native) / native;
    if (this.slowFor > 1.2 && this.quality > floor + 1e-3) {
      this.quality = Math.max(floor, this.quality * 0.8);
      this.slowFor = 0; this.frameEma = 18;
      this.resize(this.cssW, this.cssH);
    } else if (this.fastFor > 6 && this.quality < 1) {
      this.quality = Math.min(1, this.quality / 0.8);
      this.fastFor = 0;
      this.resize(this.cssW, this.cssH);
    }
  }

  draw(dt: number) {
    this.time += dt;
    this.adapt();
    const { ctx, cam } = this;
    const st = useStore.getState();
    this.ensureLayers();
    cam.update(dt);
    const W = this.canvas.width, H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#08090B';
    ctx.fillRect(0, 0, W, H);
    if (!this.layers) return;
    const L = this.layers;
    const t = L.t;
    const z = cam.zoom * this.dpr;
    ctx.setTransform(z, 0, 0, z, (cam.viewW / 2 - cam.x * cam.zoom) * this.dpr, (cam.viewH / 2 - cam.y * cam.zoom) * this.dpr);

    // world surface
    ctx.fillStyle = '#0B0F12';
    ctx.fillRect(-2000, -2000, t.W + 4000, t.H + 4000);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low'; // bilinear: 'high' filtering of full-screen layers every frame is costly
    ctx.drawImage(L.ground, 0, 0, t.W, t.H);
    // vegetation & carrion (one pre-composited layer)
    ctx.drawImage(L.food, 0, 0, t.W, t.H);
    // close up, plant cover resolves into small tufts, as dense as the biomass under them
    if (cam.zoom >= 1.4) this.drawTufts(L, Math.min(1, (cam.zoom - 1.4) / 0.8));
    // water and rocks: one pre-composited bitmap when zoomed out; when zoomed in,
    // water alone plus rocks drawn as vectors so their outlines stay sharp
    const vectorRocks = cam.zoom >= 1.6 && !!L.rockPaths;
    ctx.drawImage(vectorRocks ? L.waterSoft : L.top, 0, 0, t.W, t.H);
    if (vectorRocks) this.drawRocks(L.rockPaths!);
    if (cam.zoom > 0.6) this.drawWaterShimmer(t.W, t.H);
    // fine grain at close zoom
    if (cam.zoom > 1.2) {
      const pat = this.grainPat ?? (this.grainPat = ctx.createPattern(L.grain, 'repeat'));
      // keep the grain about one screen pixel per texel at any zoom (anchored to the world)
      if (pat) pat.setTransform(new DOMMatrix().scale(1 / (cam.zoom * this.dpr)));
      if (pat) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (cam.zoom - 1.2) / 1.5);
        ctx.fillStyle = pat;
        const b = cam.bounds(0);
        ctx.fillRect(Math.max(0, b.x0), Math.max(0, b.y0), Math.min(t.W, b.x1) - Math.max(0, b.x0), Math.min(t.H, b.y1) - Math.max(0, b.y0));
        ctx.restore();
      }
    }
    // world edge
    ctx.strokeStyle = 'rgba(141,150,159,0.18)';
    ctx.lineWidth = 1 / cam.zoom;
    ctx.strokeRect(0, 0, t.W, t.H);

    if (st.overlay === 'ecological') {
      ctx.globalAlpha = 0.85;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(L.overlay, 0, 0, t.W, t.H);
      ctx.globalAlpha = 1;
    }

    this.drawCreatures(st);
    this.drawSelection(st);
    this.drawCursor();

    // screen-space daylight and vignette are CSS layers above the canvas (see WorldView),
    // so they cost no canvas fill; only the night dimming's opacity changes here
    const light = this.client.cur?.hud.daylight ?? 1;
    const a = light < 0.98 ? Math.round((1 - light) * 0.42 * 100) / 100 : 0;
    if (this.shade && a !== this.shadeAlpha) { this.shadeAlpha = a; this.shade.style.opacity = String(a); }
  }

  private tuftTile: HTMLCanvasElement | null = null;
  private tuftMask: HTMLCanvasElement | null = null;
  private tuftPat: CanvasPattern | null = null;

  /** Plant tufts: a tiled texture of small blades, masked by the vegetation layer's density. */
  private drawTufts(L: TerrainLayers, fade: number) {
    const ctx = this.ctx;
    if (!this.tuftTile) {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const g = c.getContext('2d')!;
      let seed = 7;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      g.lineCap = 'round';
      for (let k = 0; k < 420; k++) {
        const x = rnd() * 256, y = rnd() * 256, a = -Math.PI / 2 + (rnd() - 0.5) * 1.4, len = 3 + rnd() * 6;
        const l = 52 + rnd() * 22;
        g.strokeStyle = `hsla(${92 + rnd() * 28},${32 + rnd() * 18}%,${l}%,${0.35 + rnd() * 0.4})`;
        g.lineWidth = 0.8 + rnd() * 1.1;
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 0.4) * len * 0.5, y + Math.sin(a + 0.4) * len * 0.5, x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
      }
      this.tuftTile = c;
    }
    // the mask is built at half resolution: tufts are soft detail, and this quarters its cost
    const W = Math.ceil(this.canvas.width / 2), H = Math.ceil(this.canvas.height / 2);
    if (!this.tuftMask) this.tuftMask = document.createElement('canvas');
    const m = this.tuftMask;
    if (m.width !== W || m.height !== H) { m.width = W; m.height = H; this.tuftPat = null; }
    const tr = ctx.getTransform();
    const key = `${tr.a.toFixed(4)}|${tr.e.toFixed(1)}|${tr.f.toFixed(1)}|${W}x${H}|${this.lastFieldsVerId}`;
    if (key !== this.tuftKey) {
      this.tuftKey = key;
      this.buildTuftMask(L, m, W, H, tr);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = fade;
    ctx.drawImage(m, 0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();
  }

  private tuftKey = '';
  private buildTuftMask(L: TerrainLayers, m: HTMLCanvasElement, W: number, H: number, tr: DOMMatrix) {
    const cam = this.cam, t = L.t;
    const mc = m.getContext('2d')!;
    mc.setTransform(1, 0, 0, 1, 0, 0);
    mc.globalCompositeOperation = 'source-over';
    mc.clearRect(0, 0, W, H);
    mc.setTransform(tr.a / 2, tr.b / 2, tr.c / 2, tr.d / 2, tr.e / 2, tr.f / 2);
    const pat = this.tuftPat ?? (this.tuftPat = mc.createPattern(this.tuftTile!, 'repeat'));
    if (!pat) return;
    pat.setTransform(new DOMMatrix().scale(0.35)); // a 256-px tile covers about 90 world units (pattern space is world units)
    const b = cam.bounds(0);
    const x0 = Math.max(0, b.x0), y0 = Math.max(0, b.y0), x1 = Math.min(t.W, b.x1), y1 = Math.min(t.H, b.y1);
    mc.fillStyle = pat;
    mc.fillRect(x0, y0, x1 - x0, y1 - y0);
    mc.globalCompositeOperation = 'destination-in';
    mc.imageSmoothingEnabled = true;
    mc.drawImage(L.veg, 0, 0, t.W, t.H);
  }

  private drawRocks(p: NonNullable<TerrainLayers['rockPaths']>) {
    const ctx = this.ctx;
    ctx.save();
    // soft contact shadow: two offset fills instead of a (costly) blur filter
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fill(p.shadow, 'nonzero');
    ctx.save();
    ctx.translate(-0.8, -1.2);
    ctx.fill(p.shadow, 'nonzero');
    ctx.restore();
    ctx.fillStyle = '#1d2226';
    ctx.fill(p.body, 'nonzero');
    ctx.save();
    ctx.clip(p.body, 'nonzero');
    ctx.fillStyle = '#272d32';
    ctx.fill(p.lit, 'nonzero');
    ctx.fillStyle = 'rgba(70,80,88,0.14)';
    ctx.fill(p.hi, 'nonzero');
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.2 / this.cam.zoom;
    ctx.stroke(p.body);
    ctx.restore();
  }

  private drawWaterShimmer(W: number, H: number) {
    const ctx = this.ctx;
    const L = this.layers!;
    const b = this.cam.bounds(0);
    // a few drifting caustic lines clipped to water via the water layer alpha (approximated by sampling elev)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(120,170,185,0.05)';
    ctx.lineWidth = 1.2 / this.cam.zoom;
    const t = this.time * 0.25;
    const step = 28;
    const terr = L.t;
    for (let y = Math.max(0, Math.floor(b.y0 / step) * step); y < Math.min(H, b.y1); y += step) {
      ctx.beginPath();
      let pen = false;
      for (let x = Math.max(0, b.x0); x < Math.min(W, b.x1); x += 8) {
        const gi = Math.min(terr.GH - 1, Math.floor(y / 16)) * terr.GW + Math.min(terr.GW - 1, Math.floor(x / 16));
        const wet = terr.elev[gi] < L.waterLevel - 0.02;
        const yy = y + Math.sin(x * 0.04 + t * 3 + y * 0.1) * 4;
        if (wet) { if (!pen) { ctx.moveTo(x, yy); pen = true; } else ctx.lineTo(x, yy); } else pen = false;
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private interp(): { segs: Float32Array; creatures: Float32Array; count: number; prevSegs: Float32Array | null; prevCreatures: Float32Array | null; alpha: number } | null {
    const c = this.client;
    if (!c.cur) return null;
    const now = performance.now();
    let alpha = 1;
    if (c.prev) {
      const span = Math.max(8, c.curAt - c.prevAt);
      alpha = Math.min(1, (now - c.curAt) / span);
    }
    return { segs: c.cur.segments, creatures: c.cur.creatures, count: c.cur.count, prevSegs: c.prev?.segments ?? null, prevCreatures: c.prev?.creatures ?? null, alpha };
  }

  private seg(f: ReturnType<Renderer['interp']>, ci: number, k: number, out: InterpSeg) {
    const { segs, creatures, prevSegs, prevCreatures, alpha } = f!;
    const s = (creatures[ci * CS + CF.segStart] + k) * SS;
    let x = segs[s + SF.x], y = segs[s + SF.y], a = segs[s + SF.a];
    if (prevSegs && prevCreatures && alpha < 1) {
      const pi = this.client.prevIndex.get(creatures[ci * CS + CF.id]);
      if (pi !== undefined && prevCreatures[pi * CS + CF.segCount] === creatures[ci * CS + CF.segCount]) {
        const ps = (prevCreatures[pi * CS + CF.segStart] + k) * SS;
        const px = prevSegs[ps + SF.x], py = prevSegs[ps + SF.y], pa = prevSegs[ps + SF.a];
        if (Math.abs(px - x) < 60 && Math.abs(py - y) < 60) {
          x = px + (x - px) * alpha;
          y = py + (y - py) * alpha;
          let da = a - pa;
          da = Math.atan2(Math.sin(da), Math.cos(da));
          a = pa + da * alpha;
        }
      }
    }
    out.x = x; out.y = y; out.a = a;
    out.len = segs[s + SF.len]; out.rad = segs[s + SF.rad]; out.torque = segs[s + SF.torque]; out.touch = segs[s + SF.touch];
  }

  private drawCreatures(st: ReturnType<typeof useStore.getState>) {
    const f = this.interp();
    if (!f) return;
    const { ctx, cam } = this;
    const zoom = cam.zoom;
    const b = cam.bounds(80);
    const lod = zoom < 0.45 ? 0 : zoom < 1.4 ? 1 : 2;
    const tmp: InterpSeg = { x: 0, y: 0, a: 0, len: 0, rad: 0, torque: 0, touch: 0 };
    const segBuf: InterpSeg[] = [];
    for (let k = 0; k < 12; k++) segBuf.push({ ...tmp });
    const overlay = st.overlay;
    const selected = st.selectedId;
    const lineageOn = overlay === 'lineage' && this.lineageSet.size > 0;
    this.selectedSegs = [];
    this.selectedRoot = null;
    const now = performance.now();

    // trails (sampled ~6 Hz)
    if (overlay === 'trail' || st.trails) {
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.2 / zoom;
      for (const [id, tr] of this.trails) {
        if (tr.n < 2) continue;
        ctx.strokeStyle = id === selected ? 'rgba(139,184,174,0.7)' : 'rgba(139,184,174,0.22)';
        ctx.beginPath();
        for (let i = 0; i < tr.n; i++) {
          const j = (tr.head - tr.n + i + 64) % 64;
          if (i === 0) ctx.moveTo(tr.x[j], tr.y[j]); else ctx.lineTo(tr.x[j], tr.y[j]);
        }
        ctx.stroke();
      }
    }
    const seen = new Set<number>();

    for (let ci = 0; ci < f.count; ci++) {
      const base = ci * CS;
      const id = f.creatures[base + CF.id];
      const n = f.creatures[base + CF.segCount];
      const firstS = f.creatures[base + CF.segStart] * SS;
      const rx = f.segs[firstS + SF.x], ry = f.segs[firstS + SF.y];
      seen.add(id);
      // trail sampling
      if (overlay === 'trail' || st.trails) {
        let tr = this.trails.get(id);
        if (!tr) { tr = { x: new Float32Array(64), y: new Float32Array(64), n: 0, head: 0, last: 0 }; this.trails.set(id, tr); }
        if (now - tr.last > 160) {
          tr.x[tr.head] = rx; tr.y[tr.head] = ry; tr.head = (tr.head + 1) % 64; tr.n = Math.min(64, tr.n + 1); tr.last = now;
        }
      }
      if (rx < b.x0 || rx > b.x1 || ry < b.y0 || ry > b.y1) {
        if (id === selected) { this.seg(f, ci, 0, segBuf[0]); this.selectedRoot = { x: segBuf[0].x, y: segBuf[0].y, a: segBuf[0].a }; }
        continue;
      }
      for (let k = 0; k < n; k++) this.seg(f, ci, k, segBuf[k]);
      const energy = f.creatures[base + CF.energy];
      const flags = f.creatures[base + CF.flags];
      let hue = f.creatures[base + CF.hue], sat = f.creatures[base + CF.sat] * 100, light = f.creatures[base + CF.light] * 100;
      const transl = f.creatures[base + CF.transl];
      let dim = 1;
      if (overlay === 'genetic') { hue = f.creatures[base + CF.speciesHue]; sat = 34; light = 64; }
      else if (overlay === 'energy') {
        // critical -> warning -> energy ramp
        const e = energy;
        const [h1, s1, l1] = e < 0.5 ? lerp3([355, 45, 60], [35, 58, 63], e * 2) : lerp3([35, 58, 63], [72, 60, 66], (e - 0.5) * 2);
        hue = h1; sat = s1; light = l1;
      } else if (lineageOn) {
        if (!this.lineageSet.has(id) && id !== selected) dim = 0.25;
        else { sat = 40; light = 70; }
      }
      if (id === selected) {
        this.selectedSegs = segBuf.slice(0, n).map((s) => ({ ...s }));
        this.selectedRoot = { x: segBuf[0].x, y: segBuf[0].y, a: segBuf[0].a };
      }

      if (lod === 0) {
        ctx.globalAlpha = dim;
        ctx.strokeStyle = `hsl(${hue},${sat}%,${light}%)`;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(5, segBuf[0].rad * 2);
        ctx.beginPath();
        for (let k = 0; k < n; k++) {
          const s = segBuf[k];
          const c = Math.cos(s.a) * s.len * 0.5, sn = Math.sin(s.a) * s.len * 0.5;
          ctx.moveTo(s.x - c, s.y - sn); ctx.lineTo(s.x + c, s.y + sn);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
        continue;
      }
      this.drawOrganism(segBuf, n, hue, sat, light, transl, energy, flags, lod, dim, overlay === 'physical', f.creatures[base + CF.diet], overlay === 'neural' || id === selected);
    }
    // drop trails of dead organisms
    if (this.trails.size > 0 && Math.random() < 0.02) for (const id of this.trails.keys()) if (!seen.has(id)) this.trails.delete(id);
  }

  private drawOrganism(segs: InterpSeg[], n: number, hue: number, sat: number, light: number, transl: number, energy: number, flags: number, lod: number, dim: number, physical: boolean, diet: number, neural: boolean) {
    const ctx = this.ctx;
    const zoom = this.cam.zoom;
    ctx.lineCap = 'round';
    ctx.globalAlpha = dim;
    // contact shadow
    ctx.strokeStyle = 'rgba(0,0,0,0.38)';
    for (let k = 0; k < n; k++) {
      const s = segs[k];
      const c = Math.cos(s.a) * s.len * 0.5, sn = Math.sin(s.a) * s.len * 0.5;
      ctx.lineWidth = s.rad * 2.1;
      ctx.beginPath(); ctx.moveTo(s.x - c + 1.6, s.y - sn + 2.4); ctx.lineTo(s.x + c + 1.6, s.y + sn + 2.4); ctx.stroke();
    }
    // membrane (semi-translucent)
    const memA = 0.55 + (1 - transl) * 0.4;
    ctx.strokeStyle = `hsla(${hue},${sat}%,${light * 0.62}%,${memA})`;
    for (let k = n - 1; k >= 0; k--) {
      const s = segs[k];
      const c = Math.cos(s.a) * s.len * 0.5, sn = Math.sin(s.a) * s.len * 0.5;
      ctx.lineWidth = s.rad * 2;
      ctx.beginPath(); ctx.moveTo(s.x - c, s.y - sn); ctx.lineTo(s.x + c, s.y + sn); ctx.stroke();
    }
    // inner tissue: lighter rim effect by drawing a slightly thinner, lighter stroke
    ctx.strokeStyle = `hsla(${hue},${sat}%,${light}%,${0.55 + (1 - transl) * 0.3})`;
    for (let k = n - 1; k >= 0; k--) {
      const s = segs[k];
      const c = Math.cos(s.a) * s.len * 0.5, sn = Math.sin(s.a) * s.len * 0.5;
      ctx.lineWidth = s.rad * 1.45;
      ctx.beginPath(); ctx.moveTo(s.x - c, s.y - sn); ctx.lineTo(s.x + c, s.y + sn); ctx.stroke();
    }
    // dark internal structure (core)
    ctx.strokeStyle = `hsla(${hue},${sat * 0.6}%,${light * 0.3}%,${0.55 + transl * 0.3})`;
    for (let k = 0; k < n; k++) {
      const s = segs[k];
      const c = Math.cos(s.a) * s.len * 0.42, sn = Math.sin(s.a) * s.len * 0.42;
      ctx.lineWidth = Math.max(0.6, s.rad * 0.55);
      ctx.beginPath(); ctx.moveTo(s.x - c, s.y - sn); ctx.lineTo(s.x + c, s.y + sn); ctx.stroke();
    }
    if (lod >= 2) {
      // specular highlight (light from upper-left)
      ctx.strokeStyle = `hsla(${hue},${sat * 0.5}%,92%,0.18)`;
      for (let k = 0; k < n; k++) {
        const s = segs[k];
        const c = Math.cos(s.a) * s.len * 0.35, sn = Math.sin(s.a) * s.len * 0.35;
        const ox = -s.rad * 0.4, oy = -s.rad * 0.45;
        ctx.lineWidth = Math.max(0.4, s.rad * 0.35);
        ctx.beginPath(); ctx.moveTo(s.x - c + ox, s.y - sn + oy); ctx.lineTo(s.x + c + ox, s.y + sn + oy); ctx.stroke();
      }
      // articulation points
      ctx.fillStyle = `hsla(${hue},${sat}%,${light * 0.45}%,0.9)`;
      for (let k = 1; k < n; k++) {
        const s = segs[k];
        const bx = s.x - Math.cos(s.a) * s.len * 0.5, by = s.y - Math.sin(s.a) * s.len * 0.5;
        ctx.beginPath(); ctx.arc(bx, by, Math.max(0.6, s.rad * 0.38), 0, TAU); ctx.fill();
      }
    }
    // carnivore mouthparts, drawn at every level of detail so predators are recognisable:
    // paired warm-tinted mandibles ahead of the head, longer and brighter with more carnivory
    if (diet > 0.35) {
      const s = segs[0];
      const k = (diet - 0.35) / 0.65;
      const hx = s.x + Math.cos(s.a) * (s.len * 0.5 + s.rad * 0.7), hy = s.y + Math.sin(s.a) * (s.len * 0.5 + s.rad * 0.7);
      const L = s.rad * (0.7 + 0.9 * k);
      ctx.strokeStyle = `hsla(12,72%,${58 + 10 * k}%,${0.55 + 0.4 * k})`;
      ctx.lineWidth = Math.max(0.9 / zoom, s.rad * 0.24);
      for (const side of [-1, 1]) {
        const ox = hx + Math.cos(s.a + side * 1.2) * s.rad * 0.45, oy = hy + Math.sin(s.a + side * 1.2) * s.rad * 0.45;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.quadraticCurveTo(ox + Math.cos(s.a + side * 0.5) * L * 0.7, oy + Math.sin(s.a + side * 0.5) * L * 0.7, ox + Math.cos(s.a - side * 0.35) * L, oy + Math.sin(s.a - side * 0.35) * L);
        ctx.stroke();
      }
    }
    // neural nucleus: small luminous body in the head segment
    {
      const s = segs[0];
      const act = Math.min(1, Math.abs(s.torque));
      const r = Math.max(0.8, s.rad * 0.32);
      ctx.fillStyle = neural ? `rgba(170,160,238,${0.35 + act * 0.65})` : `hsla(${hue},40%,85%,${0.25 + act * 0.35})`;
      ctx.beginPath(); ctx.arc(s.x + Math.cos(s.a) * s.len * 0.15, s.y + Math.sin(s.a) * s.len * 0.15, r, 0, TAU); ctx.fill();
    }
    if (physical) {
      // actuator torque per joint (coral = negative, teal = positive), touch contacts
      for (let k = 1; k < n; k++) {
        const s = segs[k];
        const tq = s.torque;
        const bx = s.x - Math.cos(s.a) * s.len * 0.5, by = s.y - Math.sin(s.a) * s.len * 0.5;
        ctx.strokeStyle = tq >= 0 ? `rgba(139,184,174,${0.3 + Math.abs(tq) * 0.7})` : `rgba(201,106,114,${0.3 + Math.abs(tq) * 0.7})`;
        ctx.lineWidth = 1 / zoom * 1.5;
        ctx.beginPath(); ctx.arc(bx, by, s.rad + 2 + Math.abs(tq) * 3, s.a - Math.PI / 2, s.a - Math.PI / 2 + tq * Math.PI); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(228,232,237,0.4)';
      ctx.lineWidth = 0.6 / zoom;
      for (let k = 0; k < n; k++) {
        const s = segs[k];
        const c = Math.cos(s.a) * s.len * 0.5, sn = Math.sin(s.a) * s.len * 0.5;
        ctx.beginPath(); ctx.moveTo(s.x - c, s.y - sn); ctx.lineTo(s.x + c, s.y + sn); ctx.stroke();
        if (s.touch > 0.05) { ctx.fillStyle = `rgba(215,165,104,${s.touch})`; ctx.beginPath(); ctx.arc(s.x, s.y, s.rad * 0.6, 0, TAU); ctx.fill(); }
      }
    }
    // state indicators
    if (flags & FLAG.attacked) {
      const s = segs[0];
      ctx.strokeStyle = 'rgba(201,106,114,0.8)';
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.rad * 2.4, 0, TAU); ctx.stroke();
    }
    if ((flags & FLAG.reproducing) && lod >= 1) {
      const s = segs[0];
      ctx.strokeStyle = 'rgba(200,221,118,0.45)';
      ctx.lineWidth = 0.8 / zoom;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.rad * 3, 0, TAU); ctx.stroke();
    }
    if ((flags & FLAG.bookmarked) && lod >= 1) {
      const s = segs[0];
      ctx.fillStyle = 'rgba(139,184,174,0.9)';
      ctx.beginPath(); ctx.arc(s.x, s.y - s.rad - 4, 1.4, 0, TAU); ctx.fill();
    }
    void energy;
    ctx.globalAlpha = 1;
  }

  private drawSelection(st: ReturnType<typeof useStore.getState>) {
    const { ctx, cam } = this;
    const r = this.selectedRoot;
    if (!r) return;
    const segs = this.selectedSegs;
    let ext = 20;
    for (const s of segs) ext = Math.max(ext, Math.hypot(s.x - r.x, s.y - r.y) + s.len * 0.5 + s.rad);
    ctx.save();
    ctx.strokeStyle = 'rgba(139,184,174,0.75)';
    ctx.lineWidth = 1 / cam.zoom;
    ctx.setLineDash([4 / cam.zoom, 4 / cam.zoom]);
    ctx.lineDashOffset = -this.time * 8 / cam.zoom;
    ctx.beginPath(); ctx.arc(r.x, r.y, ext + 8, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    // heading tick
    ctx.beginPath();
    ctx.moveTo(r.x + Math.cos(r.a) * (ext + 8), r.y + Math.sin(r.a) * (ext + 8));
    ctx.lineTo(r.x + Math.cos(r.a) * (ext + 14), r.y + Math.sin(r.a) * (ext + 14));
    ctx.stroke();
    // highlighted joint
    if (st.highlightJoint > 0 && segs[st.highlightJoint]) {
      const s = segs[st.highlightJoint];
      const bx = s.x - Math.cos(s.a) * s.len * 0.5, by = s.y - Math.sin(s.a) * s.len * 0.5;
      ctx.strokeStyle = 'rgba(170,160,238,0.95)';
      ctx.lineWidth = 1.6 / cam.zoom;
      ctx.beginPath(); ctx.arc(bx, by, s.rad + 3, 0, TAU); ctx.stroke();
      ctx.lineWidth = s.rad * 2 + 2;
      ctx.strokeStyle = 'rgba(170,160,238,0.25)';
      ctx.beginPath();
      ctx.moveTo(s.x - Math.cos(s.a) * s.len * 0.5, s.y - Math.sin(s.a) * s.len * 0.5);
      ctx.lineTo(s.x + Math.cos(s.a) * s.len * 0.5, s.y + Math.sin(s.a) * s.len * 0.5);
      ctx.stroke();
    }
    // sensory region of a highlighted sensor
    const sens = st.highlightSensor;
    const g = st.detailGenome;
    if (sens && g && segs.length) {
      const range = g.bio.sensorRange * (0.55 + 0.45 * (this.client.cur?.hud.daylight ?? 1));
      const fov = g.bio.fov;
      const head = segs[0];
      ctx.fillStyle = 'rgba(170,160,238,0.10)';
      ctx.strokeStyle = 'rgba(170,160,238,0.6)';
      ctx.lineWidth = 1 / cam.zoom;
      const sector = (k: number) => {
        const a0 = head.a + (k - 1) * (fov / 3) - fov / 6, a1 = a0 + fov / 3;
        ctx.beginPath(); ctx.moveTo(head.x, head.y); ctx.arc(head.x, head.y, range, a0, a1); ctx.closePath(); ctx.fill(); ctx.stroke();
      };
      // in screen coords (y down) the "right" sector is at negative angle offset
      if (/R$/.test(sens) && /^(food|org)/.test(sens)) sector(0);
      else if (/C$/.test(sens) && /^(food|org)/.test(sens)) sector(1);
      else if (/L$/.test(sens) && /^(food|org)/.test(sens)) sector(2);
      else if (sens === 'kin' || sens === 'size') { for (let k = 0; k < 3; k++) sector(k); }
      else if (sens.startsWith('chem') || sens === 'scent') {
        const off = head.rad + 5;
        const fx = head.x + Math.cos(head.a) * (head.len * 0.5 + 3), fy = head.y + Math.sin(head.a) * (head.len * 0.5 + 3);
        const left = sens === 'chemL';
        const px = sens === 'scent' ? head.x : fx + Math.sin(head.a) * off * (left ? 1 : -1);
        const py = sens === 'scent' ? head.y : fy - Math.cos(head.a) * off * (left ? 1 : -1);
        ctx.beginPath(); ctx.arc(px, py, 6, 0, TAU); ctx.fill(); ctx.stroke();
      } else if (sens.startsWith('touch')) {
        for (let k = sens === 'touchH' ? 0 : 1; k < (sens === 'touchH' ? 1 : segs.length); k++) {
          const s = segs[k];
          ctx.beginPath(); ctx.arc(s.x, s.y, s.rad + s.len * 0.5 + 2, 0, TAU); ctx.stroke();
        }
      } else if (/^a\d+$/.test(sens)) {
        // proprioceptive joint sensor -> highlight that joint
        const segId = +sens.slice(1);
        const idx = g.segments.findIndex((s) => s.id === segId);
        if (idx > 0 && segs[idx]) {
          const s = segs[idx];
          ctx.beginPath(); ctx.arc(s.x - Math.cos(s.a) * s.len * 0.5, s.y - Math.sin(s.a) * s.len * 0.5, s.rad + 3, 0, TAU); ctx.stroke();
        }
      } else {
        ctx.beginPath(); ctx.arc(head.x, head.y, head.rad + 6, 0, TAU); ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawCursor() {
    const c = this.cursor;
    if (!c) return;
    const { ctx, cam } = this;
    ctx.save();
    ctx.lineWidth = 1 / cam.zoom;
    if (c.drag) {
      const d = c.drag;
      ctx.strokeStyle = 'rgba(139,184,174,0.8)';
      ctx.fillStyle = 'rgba(139,184,174,0.06)';
      ctx.setLineDash([3 / cam.zoom, 3 / cam.zoom]);
      ctx.fillRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      ctx.strokeRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
    }
    if (c.measure) {
      const m = c.measure;
      ctx.strokeStyle = 'rgba(228,232,237,0.8)';
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(m.x0, m.y0); ctx.lineTo(m.x1, m.y1); ctx.stroke();
      for (const [x, y] of [[m.x0, m.y0], [m.x1, m.y1]]) { ctx.beginPath(); ctx.arc(x, y, 3 / cam.zoom, 0, TAU); ctx.stroke(); }
      const d = Math.hypot(m.x1 - m.x0, m.y1 - m.y0);
      ctx.setLineDash([2 / cam.zoom, 3 / cam.zoom]);
      ctx.strokeStyle = 'rgba(228,232,237,0.25)';
      ctx.beginPath(); ctx.arc(m.x0, m.y0, d, 0, TAU); ctx.stroke();
    }
    if (c.radius > 0) {
      ctx.setLineDash([]);
      const col = c.kind === 'temperature' ? 'rgba(215,165,104,0.8)' : c.kind === 'terrain' ? 'rgba(141,150,159,0.8)' : c.kind === 'event' ? 'rgba(201,106,114,0.7)' : 'rgba(200,221,118,0.75)';
      ctx.strokeStyle = col;
      ctx.beginPath(); ctx.arc(c.x, c.y, c.radius, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.3;
      ctx.beginPath(); ctx.arc(c.x, c.y, c.radius * 0.5, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  }
}

function lerp3(a: number[], b: number[], t: number) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

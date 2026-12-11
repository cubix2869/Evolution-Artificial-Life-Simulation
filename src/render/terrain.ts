import type { FieldsMsg, TerrainMsg } from '../sim/protocol';
import { Noise2D } from '../sim/noise';
import { Rng } from '../sim/rng';

const ROCK_R = 16 * 0.72;

function smooth(e0: number, e1: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Bilinear sample of a grid field at fractional grid coords. */
function bil(f: ArrayLike<number>, GW: number, GH: number, gx: number, gy: number) {
  gx = Math.max(0, Math.min(GW - 1.001, gx)); gy = Math.max(0, Math.min(GH - 1.001, gy));
  const x0 = Math.floor(gx), y0 = Math.floor(gy), tx = gx - x0, ty = gy - y0, i = y0 * GW + x0;
  const a = f[i], b = f[i + 1], c = f[i + GW], d = f[i + GW + 1];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

/**
 * Pre-rendered terrain layers: organic ground (static), water (rebuilt when
 * the water level moves), rocks (rebuilt when obstacles change), and
 * low-resolution field layers for vegetation, carrion and overlays.
 */
export class TerrainLayers {
  t: TerrainMsg;
  ground: HTMLCanvasElement;
  water: HTMLCanvasElement;
  rocks: HTMLCanvasElement;
  veg: HTMLCanvasElement;
  meat: HTMLCanvasElement;
  overlay: HTMLCanvasElement;
  grain: HTMLCanvasElement;
  /** Vegetation and carrion composited into one layer (one full-screen draw instead of two). */
  food: HTMLCanvasElement;
  /** Water and rocks composited into one layer, rebuilt only when either changes. */
  top: HTMLCanvasElement;
  /** Water alone at the same resolution, for close zoom where rocks are drawn as vectors. */
  waterSoft: HTMLCanvasElement;
  /** Rock outlines as vector paths (world units), so rocks stay sharp when zoomed in. */
  rockPaths: { shadow: Path2D; body: Path2D; lit: Path2D; hi: Path2D } | null = null;
  private topKey = '';
  scale: number;
  waterLevel = NaN;
  rockKey = '';
  overlayKey = '';

  constructor(t: TerrainMsg) {
    this.t = t;
    this.scale = Math.min(1, 2400 / Math.max(t.W, t.H));
    this.ground = document.createElement('canvas');
    this.water = document.createElement('canvas');
    this.rocks = document.createElement('canvas');
    this.veg = document.createElement('canvas');
    this.meat = document.createElement('canvas');
    this.overlay = document.createElement('canvas');
    this.grain = makeGrain();
    this.food = document.createElement('canvas');
    this.top = document.createElement('canvas');
    this.waterSoft = document.createElement('canvas');
    for (const c of [this.veg, this.meat, this.overlay, this.food]) { c.width = t.GW; c.height = t.GH; }
    this.buildGround();
    this.buildWater(t.waterLevel);
    this.buildRocks();
    this.buildTop();
  }

  update(t: TerrainMsg) {
    const reground = t.seed !== this.t.seed || t.W !== this.t.W || t.style !== this.t.style;
    // field layers are one pixel per grid cell: resize them when the grid changes,
    // otherwise a new world's plant and carrion fields are drawn sheared
    if (t.GW !== this.t.GW || t.GH !== this.t.GH) for (const c of [this.veg, this.meat, this.overlay, this.food]) { c.width = t.GW; c.height = t.GH; }
    this.t = t;
    if (reground) { this.buildGround(); this.waterLevel = NaN; }
    this.buildWater(t.waterLevel);
    this.buildRocks();
    this.buildTop();
  }

  /** Composite water and rocks (rocks on top) at the rock layer's resolution. */
  private buildTop() {
    const key = `${this.rockKey}|${this.waterLevel}`;
    if (key === this.topKey && this.top.width) return;
    this.topKey = key;
    const ws = this.waterSoft;
    ws.width = this.rocks.width; ws.height = this.rocks.height;
    const wctx = ws.getContext('2d')!;
    wctx.clearRect(0, 0, ws.width, ws.height);
    wctx.imageSmoothingEnabled = true;
    wctx.imageSmoothingQuality = 'high';
    // a light blur smooths the shoreline, which is built from a coarse elevation grid
    wctx.filter = `blur(${Math.max(1, ws.width / this.water.width * 0.3).toFixed(2)}px)`;
    wctx.drawImage(this.water, 0, 0, ws.width, ws.height);
    wctx.filter = 'none';
    const c = this.top;
    c.width = this.rocks.width; c.height = this.rocks.height;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(ws, 0, 0);
    ctx.drawImage(this.rocks, 0, 0);
  }

  private buildGround() {
    const { t } = this;
    const W = Math.round(t.W * this.scale * 0.5), H = Math.round(t.H * this.scale * 0.5);
    const c = this.ground;
    c.width = W; c.height = H;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(W, H);
    const n1 = new Noise2D(new Rng(t.seed + ':g1'));
    const n2 = new Noise2D(new Rng(t.seed + ':g2'));
    const d = img.data;
    const flat = t.style === 'flat' || t.style === 'arena';
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const wx = (px / W) * t.W, wy = (py / H) * t.H;
        const gx = wx / t.cell - 0.5, gy = wy / t.cell - 0.5;
        const e = bil(t.elev, t.GW, t.GH, gx, gy);
        const m = bil(t.moist, t.GW, t.GH, gx, gy);
        const f = bil(t.fert, t.GW, t.GH, gx, gy);
        const temp = bil(t.baseTemp, t.GW, t.GH, gx, gy);
        const res = bil(t.resist, t.GW, t.GH, gx, gy);
        const fine = n1.fbm(wx * 0.03, wy * 0.03, 3);
        const micro = n2.noise(wx * 0.12, wy * 0.12);
        // base: very dark slate; moisture -> teal-olive, dry -> warm umber, cold -> blue-grey
        let r = 15, g = 19, b = 20;
        const lum = flat ? 0 : (e + 0.3) * 7;
        r += lum; g += lum; b += lum;
        // hillshade: slopes facing the light (upper left) are brighter, so relief reads at a glance
        if (!flat) {
          const hx = bil(t.elev, t.GW, t.GH, gx + 1, gy) - bil(t.elev, t.GW, t.GH, gx - 1, gy);
          const hy = bil(t.elev, t.GW, t.GH, gx, gy + 1) - bil(t.elev, t.GW, t.GH, gx, gy - 1);
          const sh = Math.max(-11, Math.min(11, (hx + hy) * 95));
          r += sh; g += sh; b += sh * 0.9;
        }
        // damp, fertile ground leans moss green; dry ground leans warm umber
        r += (1 - m) * 8 + Math.max(0, temp) * 4; g += m * 5 + f * 5; b += m * 3 + Math.max(0, -temp) * 6;
        r += (res - 1) * 3; g += (res - 1) * 4;
        const tex = fine * 5 + micro * 2.2;
        r += tex; g += tex; b += tex;
        // faint contour lines on elevation for geography
        if (!flat) {
          const cl = Math.abs(((e * 14) % 1 + 1) % 1 - 0.5);
          if (cl < 0.035) { r += 4; g += 5; b += 5; }
        }
        const i = (py * W + px) * 4;
        d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  private buildWater(level: number) {
    if (Math.abs(level - this.waterLevel) < 0.004) return;
    this.waterLevel = level;
    const { t } = this;
    const R = 8; // pixels per grid cell
    const W = t.GW * R, H = t.GH * R;
    const c = this.water;
    c.width = W; c.height = H;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(W, H);
    const d = img.data;
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      const gx = px / R - 0.5, gy = py / R - 0.5;
      const e = bil(t.elev, t.GW, t.GH, gx, gy);
      const depth = level - e;
      const i = (py * W + px) * 4;
      if (depth < -0.02) { d[i + 3] = 0; continue; }
      const a = smooth(-0.008, 0.004, depth);
      const deep = smooth(0, 0.25, depth);
      // #396778 water, darker with depth
      d[i] = 52 - deep * 30; d[i + 1] = 104 - deep * 52; d[i + 2] = 124 - deep * 48;
      d[i + 3] = (0.35 + 0.45 * deep) * 255 * a;
      // shallow margin: a soft, lighter band that fades out over the first stretch of water
      const rim = 1 - smooth(0, 0.028, depth);
      if (rim > 0) { d[i] += 26 * rim; d[i + 1] += 40 * rim; d[i + 2] += 36 * rim; d[i + 3] = Math.max(d[i + 3], 120 * rim * a); }
    }
    ctx.putImageData(img, 0, 0);
  }

  buildRocks() {
    const { t } = this;
    const key = `${t.seed}|${t.W}x${t.H}|${t.style}|${t.version}`;
    if (this.rockKey === key && this.rocks.width) return;
    this.rockKey = key;
    const s = this.scale;
    const c = this.rocks;
    c.width = Math.round(t.W * s); c.height = Math.round(t.H * s);
    const ctx = c.getContext('2d')!;
    ctx.scale(s, s);
    const cells: [number, number, number][] = [];
    for (let gy = 0; gy < t.GH; gy++) for (let gx = 0; gx < t.GW; gx++) {
      if (t.rock[gy * t.GW + gx]) cells.push([gx, gy, gy * t.GW + gx]);
    }
    const jit = (i: number, k: number) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    // All rock cells are traced into one path so neighbouring cells merge into a single outcrop.
    const blobPath = (dx: number, dy: number, scale: number) => {
      const p = new Path2D();
      for (const [gx, gy, i] of cells) {
        const cx = (gx + 0.5) * 16 + (jit(i, 2) - 0.5) * 3 + dx, cy = (gy + 0.5) * 16 + (jit(i, 3) - 0.5) * 3 + dy;
        const r = ROCK_R * 1.18 * scale * (0.92 + jit(i, 1) * 0.2);
        const k = 9;
        for (let a = 0; a <= k; a++) {
          const ang = (a / k) * Math.PI * 2;
          const rr = r * (0.86 + jit(i, a + 10) * 0.22);
          const x = cx + Math.cos(ang) * rr, y = cy + Math.sin(ang) * rr;
          if (a === 0) p.moveTo(x, y); else p.lineTo(x, y);
        }
        p.closePath();
      }
      return p;
    };
    if (!cells.length) { this.rockPaths = null; return; }
    const body = blobPath(0, 0, 1);
    this.rockPaths = { shadow: blobPath(2.5, 4, 1.02), body, lit: blobPath(-2.5, -3, 0.82), hi: blobPath(-4, -5, 0.45) };
    // soft contact shadow
    ctx.save();
    ctx.filter = 'blur(3px)';
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.translate(2.5, 4);
    ctx.fill(blobPath(0, 0, 1.02), 'nonzero');
    ctx.restore();
    ctx.fillStyle = '#1d2226';
    ctx.fill(body, 'nonzero');
    // top-left lit face, clipped to the outcrop
    ctx.save();
    ctx.clip(body, 'nonzero');
    ctx.fillStyle = '#272d32';
    ctx.fill(blobPath(-2.5, -3, 0.82), 'nonzero');
    ctx.filter = 'blur(2px)';
    ctx.fillStyle = 'rgba(70,80,88,0.18)';
    ctx.fill(blobPath(-4, -5, 0.45), 'nonzero');
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke(body);
  }

  /** Update field layers (vegetation / carrion). */
  updateFields(f: FieldsMsg) {
    const { GW, GH } = this.t;
    paint(this.veg, GW, GH, (i, d) => {
      const v = f.R[i] / 255;
      // soft moss green, brighter and more opaque where biomass is dense
      d[0] = 92 + v * 40; d[1] = 128 + v * 62; d[2] = 82 + v * 14; d[3] = Math.min(255, Math.pow(v, 0.75) * 150);
    });
    paint(this.meat, GW, GH, (i, d) => {
      const v = f.M[i] / 255;
      d[0] = 150; d[1] = 92; d[2] = 82; d[3] = Math.min(255, v * 170);
    });
    const ctx = this.food.getContext('2d')!;
    ctx.clearRect(0, 0, this.food.width, this.food.height);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(this.veg, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(this.meat, 0, 0);
  }

  /** Ecological overlay for a chosen field. */
  updateOverlay(field: string, f: FieldsMsg) {
    const { GW, GH } = this.t;
    const t = this.t;
    paint(this.overlay, GW, GH, (i, d) => {
      switch (field) {
        case 'temperature': {
          const v = f.temp[i] / 100; // -1.27..1.27
          if (v >= 0) { d[0] = 215; d[1] = 140; d[2] = 104; } else { d[0] = 110; d[1] = 160; d[2] = 205; }
          d[3] = Math.min(200, Math.abs(v) * 170);
          break;
        }
        case 'toxicity': d[0] = 175; d[1] = 168; d[2] = 96; d[3] = (f.tox[i] / 255) * 200; break;
        case 'moisture': d[0] = 80; d[1] = 140; d[2] = 170; d[3] = t.moist[i] * 160; break;
        case 'resistance': { const v = Math.max(0, Math.min(1, (t.resist[i] - 0.6) / 1.8)); d[0] = 200; d[1] = 170; d[2] = 120; d[3] = v * 170; break; }
        case 'scent': d[0] = 170; d[1] = 160; d[2] = 238; d[3] = Math.min(220, f.scent[i] * 2); break;
        case 'carrion': d[0] = 201; d[1] = 106; d[2] = 114; d[3] = Math.min(230, f.M[i] * 1.5); break;
        default: { // plant density relative to capacity
          const v = f.R[i] / 255, k = f.K[i] / 255;
          d[0] = 200; d[1] = 221; d[2] = 118; d[3] = Math.min(220, v * 220);
          if (k > 0.02 && v < k * 0.25) { d[0] = 215; d[1] = 165; d[2] = 104; d[3] = Math.max(d[3], 60); }
        }
      }
    });
  }
}

function paint(c: HTMLCanvasElement, W: number, H: number, fn: (i: number, d: Uint8ClampedArray | number[]) => void) {
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const px = [0, 0, 0, 0];
  for (let i = 0; i < W * H; i++) {
    px[0] = 0; px[1] = 0; px[2] = 0; px[3] = 0;
    fn(i, px);
    d[i * 4] = px[0]; d[i * 4 + 1] = px[1]; d[i * 4 + 2] = px[2]; d[i * 4 + 3] = px[3];
  }
  ctx.putImageData(img, 0, 0);
}

function makeGrain(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(256, 256);
  const r = new Rng('grain');
  for (let i = 0; i < 256 * 256; i++) {
    const v = r.next() * 255;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 18;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

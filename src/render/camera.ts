const REDUCED_MOTION = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Smooth 2D camera. All changes go to target values; the visible state eases
 * toward them every frame (frame-rate independent exponential smoothing).
 * Zoom is anchored around a screen point so wheel zoom centres on the cursor.
 */
export class Camera {
  x = 900; y = 600; zoom = 0.5;
  tx = 900; ty = 600; tzoom = 0.5;
  viewW = 1; viewH = 1;
  worldW = 1800; worldH = 1200;
  minZoom = 0.2; maxZoom = 8;
  /** Anchor for zoom-at-cursor: world point that must stay under screen point. */
  private anchor: { sx: number; sy: number; wx: number; wy: number } | null = null;

  setWorld(w: number, h: number) {
    this.worldW = w; this.worldH = h;
    this.minZoom = Math.min(this.viewW / (w * 1.15), this.viewH / (h * 1.15));
  }

  resize(w: number, h: number) {
    this.viewW = w; this.viewH = h;
    this.minZoom = Math.min(w / (this.worldW * 1.15), h / (this.worldH * 1.15));
  }

  overview(instant = false) {
    this.tx = this.worldW / 2; this.ty = this.worldH / 2;
    const contain = Math.min(this.viewW / (this.worldW * 1.04), this.viewH / (this.worldH * 1.04));
    const cover = Math.max(this.viewW / this.worldW, this.viewH / this.worldH);
    // On a tall, narrow screen (a phone held upright) "contain" leaves most of the
    // screen empty; fill the height instead, up to 2.4x closer, and let the user pan.
    const portrait = this.viewH > this.viewW * 1.25;
    this.tzoom = Math.max(this.minZoom, portrait ? Math.min(cover, contain * 2.4) : contain);
    this.anchor = null;
    if (instant) { this.x = this.tx; this.y = this.ty; this.zoom = this.tzoom; }
  }

  zoomAt(sx: number, sy: number, factor: number) {
    const w = this.screenToWorld(sx, sy);
    this.tzoom = clamp(this.tzoom * factor, this.minZoom, this.maxZoom);
    this.anchor = { sx, sy, wx: w.x, wy: w.y };
  }

  panBy(dxScreen: number, dyScreen: number) {
    this.tx -= dxScreen / this.zoom;
    this.ty -= dyScreen / this.zoom;
    this.x -= dxScreen / this.zoom;
    this.y -= dyScreen / this.zoom;
    this.anchor = null;
    this.clampTarget();
  }

  focus(x: number, y: number, zoom?: number) {
    this.tx = x; this.ty = y;
    if (zoom !== undefined) this.tzoom = clamp(zoom, this.minZoom, this.maxZoom);
    this.anchor = null;
  }

  update(dt: number) {
    // with the system "reduce motion" setting, camera moves are instant instead of eased
    const k = REDUCED_MOTION ? 1 : 1 - Math.exp(-dt * 9);
    this.zoom += (this.tzoom - this.zoom) * k;
    if (this.anchor) {
      // keep the anchored world point under the cursor while zoom eases
      const a = this.anchor;
      this.x = a.wx - (a.sx - this.viewW / 2) / this.zoom;
      this.y = a.wy - (a.sy - this.viewH / 2) / this.zoom;
      this.tx = this.x; this.ty = this.y;
      if (Math.abs(this.tzoom - this.zoom) < this.zoom * 0.002) this.anchor = null;
    } else {
      this.x += (this.tx - this.x) * k;
      this.y += (this.ty - this.y) * k;
    }
    this.clampTarget();
  }

  private clampTarget() {
    const mx = this.worldW * 0.1, my = this.worldH * 0.1;
    this.tx = clamp(this.tx, -mx, this.worldW + mx);
    this.ty = clamp(this.ty, -my, this.worldH + my);
    this.x = clamp(this.x, -mx, this.worldW + mx);
    this.y = clamp(this.y, -my, this.worldH + my);
  }

  screenToWorld(sx: number, sy: number) {
    return { x: this.x + (sx - this.viewW / 2) / this.zoom, y: this.y + (sy - this.viewH / 2) / this.zoom };
  }

  worldToScreen(wx: number, wy: number) {
    return { x: (wx - this.x) * this.zoom + this.viewW / 2, y: (wy - this.y) * this.zoom + this.viewH / 2 };
  }

  /** Visible world rect with margin. */
  bounds(margin = 40) {
    const hw = this.viewW / 2 / this.zoom + margin, hh = this.viewH / 2 / this.zoom + margin;
    return { x0: this.x - hw, y0: this.y - hh, x1: this.x + hw, y1: this.y + hh };
  }
}

function clamp(v: number, a: number, b: number) { return v < a ? a : v > b ? b : v; }

import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { Body } from '../sim/body';
import type { Genome } from '../sim/genome';
import { segmentMass } from '../sim/genome';

interface Seg { x: number; y: number; a: number; len: number; rad: number; vx: number; vy: number; touch: number }

/** Rest-pose segments for a genome (used for preserved/dead specimens and thumbnails). */
export function restPose(g: Genome): Seg[] {
  const b = new Body(g, 0, 0, -Math.PI / 2);
  const out: Seg[] = [];
  for (let i = 0; i < b.n; i++) out.push({ x: b.x[i], y: b.y[i], a: b.a[i], len: b.len[i], rad: b.rad[i], vx: 0, vy: 0, touch: 0 });
  return out;
}

export function drawSegs(ctx: CanvasRenderingContext2D, segs: Seg[], cx: number, cy: number, scale: number, hue: number, sat = 30, light = 62, opts: { core?: boolean; joints?: boolean; alpha?: number } = {}) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  const a = opts.alpha ?? 1;
  ctx.strokeStyle = `hsla(${hue},${sat}%,${light * 0.62}%,${0.85 * a})`;
  for (const s of segs) { const c = Math.cos(s.a) * s.len / 2, sn = Math.sin(s.a) * s.len / 2; ctx.lineWidth = s.rad * 2; ctx.beginPath(); ctx.moveTo(s.x - c, s.y - sn); ctx.lineTo(s.x + c, s.y + sn); ctx.stroke(); }
  ctx.strokeStyle = `hsla(${hue},${sat}%,${light}%,${0.8 * a})`;
  for (const s of segs) { const c = Math.cos(s.a) * s.len / 2, sn = Math.sin(s.a) * s.len / 2; ctx.lineWidth = s.rad * 1.45; ctx.beginPath(); ctx.moveTo(s.x - c, s.y - sn); ctx.lineTo(s.x + c, s.y + sn); ctx.stroke(); }
  if (opts.core !== false) {
    ctx.strokeStyle = `hsla(${hue},${sat * 0.6}%,${light * 0.3}%,${0.8 * a})`;
    for (const s of segs) { const c = Math.cos(s.a) * s.len * 0.42, sn = Math.sin(s.a) * s.len * 0.42; ctx.lineWidth = Math.max(0.5, s.rad * 0.55); ctx.beginPath(); ctx.moveTo(s.x - c, s.y - sn); ctx.lineTo(s.x + c, s.y + sn); ctx.stroke(); }
  }
  if (opts.joints) {
    ctx.fillStyle = `hsla(${hue},${sat}%,${light * 0.4}%,1)`;
    for (let k = 1; k < segs.length; k++) { const s = segs[k]; ctx.beginPath(); ctx.arc(s.x - Math.cos(s.a) * s.len / 2, s.y - Math.sin(s.a) * s.len / 2, Math.max(0.6, s.rad * 0.38), 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.restore();
}

/** Fit transform for a set of segments into a box. */
export function fit(segs: Seg[], w: number, h: number, pad = 10) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segs) {
    const c = Math.abs(Math.cos(s.a)) * s.len / 2 + s.rad, sn = Math.abs(Math.sin(s.a)) * s.len / 2 + s.rad;
    x0 = Math.min(x0, s.x - c); x1 = Math.max(x1, s.x + c); y0 = Math.min(y0, s.y - sn); y1 = Math.max(y1, s.y + sn);
  }
  const scale = Math.min((w - pad * 2) / Math.max(1, x1 - x0), (h - pad * 2) / Math.max(1, y1 - y0), 6);
  return { scale, cx: w / 2 - ((x0 + x1) / 2) * scale, cy: h / 2 - ((y0 + y1) / 2) * scale };
}

export function GenomeThumb({ genome, hue, w = 104, h = 64 }: { genome: Genome; hue: number; w?: number; h?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const segs = restPose(genome);
    const f = fit(segs, w, h, 6);
    drawSegs(ctx, segs, f.cx, f.cy, f.scale, hue, 30, 62, { joints: true });
  }, [genome, hue, w, h]);
  return <canvas ref={ref} style={{ width: w, height: h, display: 'block' }} />;
}

type OverlayKey = 'angles' | 'velocity' | 'forces' | 'collision' | 'friction' | 'sensors' | 'com';
const LABELS: Record<OverlayKey, string> = { angles: 'Joint angles', velocity: 'Velocity', forces: 'Actuator forces', collision: 'Collision geometry', friction: 'Directional friction', sensors: 'Sensory range', com: 'Centre of mass' };

export function AnatomyView() {
  const ref = useRef<HTMLCanvasElement>(null);
  const d = useStore((s) => s.detail);
  const g = useStore((s) => s.detailGenome);
  const hj = useStore((s) => s.highlightJoint);
  const set = useStore((s) => s.set);
  const [ov, setOv] = useState<Record<OverlayKey, boolean>>({ angles: true, velocity: false, forces: true, collision: false, friction: false, sensors: false, com: true });
  const W = 328, H = 250;

  useEffect(() => {
    const c = ref.current;
    if (!c || !g || !d) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // fine reference grid
    ctx.strokeStyle = 'rgba(38,44,51,0.5)'; ctx.lineWidth = 0.5;
    for (let x = 0; x < W; x += 16) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 16) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    // body frame: rotate so the head points up
    let segs: Seg[];
    let com = { x: 0, y: 0 };
    if (d.alive && d.segs.length) {
      const r = d.segs[0];
      const rot = -Math.PI / 2 - r.a;
      const cs = Math.cos(rot), sn = Math.sin(rot);
      com = { x: (d.com.x - r.x) * cs - (d.com.y - r.y) * sn, y: (d.com.x - r.x) * sn + (d.com.y - r.y) * cs };
      segs = d.segs.map((s) => ({ ...s, x: (s.x - r.x) * cs - (s.y - r.y) * sn, y: (s.x - r.x) * sn + (s.y - r.y) * cs, a: s.a + rot, vx: s.vx * cs - s.vy * sn, vy: s.vx * sn + s.vy * cs }));
    } else {
      segs = restPose(g);
      let m = 0;
      g.segments.forEach((sg, i) => { const mm = segmentMass(sg); m += mm; com.x += segs[i].x * mm; com.y += segs[i].y * mm; });
      com = { x: com.x / m, y: com.y / m };
    }
    const f = fit(segs, W, H, 34);
    const hue = g.look.hue;
    const sc = f.scale;
    const P = (x: number, y: number) => ({ x: f.cx + x * sc, y: f.cy + y * sc });
    if (ov.sensors) {
      const head = segs[0];
      const range = g.bio.sensorRange;
      const hp = P(head.x, head.y);
      ctx.fillStyle = 'rgba(170,160,238,0.06)'; ctx.strokeStyle = 'rgba(170,160,238,0.35)'; ctx.lineWidth = 0.8;
      for (let k = 0; k < 3; k++) {
        const a0 = head.a + (k - 1) * (g.bio.fov / 3) - g.bio.fov / 6;
        ctx.beginPath(); ctx.moveTo(hp.x, hp.y); ctx.arc(hp.x, hp.y, Math.min(range * sc, 140), a0, a0 + g.bio.fov / 3); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    drawSegs(ctx, segs, f.cx, f.cy, sc, hue, g.look.sat * 100, g.look.light * 100, { joints: true });
    ctx.lineWidth = 1;
    if (ov.collision) {
      ctx.strokeStyle = 'rgba(228,232,237,0.5)'; ctx.setLineDash([2, 2]);
      for (const s of segs) {
        const c = Math.cos(s.a), sn = Math.sin(s.a);
        const a = P(s.x - c * s.len / 2, s.y - sn * s.len / 2), b = P(s.x + c * s.len / 2, s.y + sn * s.len / 2);
        const r = s.rad * sc;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.beginPath();
        ctx.arc(b.x, b.y, r, ang - Math.PI / 2, ang + Math.PI / 2);
        ctx.arc(a.x, a.y, r, ang + Math.PI / 2, ang + Math.PI * 1.5);
        ctx.closePath(); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (ov.friction) {
      // lateral (normal) resistance arrows are longer than longitudinal ones by the anisotropy ratio
      g.segments.forEach((sg, i) => {
        const s = segs[i]; const p = P(s.x, s.y);
        const c = Math.cos(s.a), sn = Math.sin(s.a);
        const ln = 10 + Math.min(18, sg.aniso * 2), lt = 10;
        ctx.strokeStyle = 'rgba(57,103,120,0.9)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(p.x - sn * ln, p.y + c * ln); ctx.lineTo(p.x + sn * ln, p.y - c * ln); ctx.stroke();
        ctx.strokeStyle = 'rgba(141,150,159,0.6)';
        ctx.beginPath(); ctx.moveTo(p.x - c * lt * 0.5, p.y - sn * lt * 0.5); ctx.lineTo(p.x + c * lt * 0.5, p.y + sn * lt * 0.5); ctx.stroke();
      });
    }
    for (let k = 1; k < segs.length; k++) {
      const s = segs[k];
      const jp = P(s.x - Math.cos(s.a) * s.len / 2, s.y - Math.sin(s.a) * s.len / 2);
      const j = d.joints[k - 1];
      if (k === hj) { ctx.strokeStyle = 'rgba(170,160,238,1)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(jp.x, jp.y, s.rad * sc + 4, 0, Math.PI * 2); ctx.stroke(); }
      if (ov.angles) {
        const parentA = segs[g.segments[k].parent].a + g.segments[k].restAngle;
        const range = g.segments[k].range;
        ctx.strokeStyle = 'rgba(83,93,104,0.8)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(jp.x, jp.y, 9, parentA - range, parentA + range); ctx.stroke();
        if (j) {
          ctx.strokeStyle = 'rgba(228,232,237,0.7)';
          ctx.beginPath(); ctx.moveTo(jp.x, jp.y); ctx.lineTo(jp.x + Math.cos(parentA + j.angle) * 11, jp.y + Math.sin(parentA + j.angle) * 11); ctx.stroke();
          ctx.strokeStyle = 'rgba(170,160,238,0.7)'; ctx.setLineDash([1.5, 1.5]);
          ctx.beginPath(); ctx.moveTo(jp.x, jp.y); ctx.lineTo(jp.x + Math.cos(parentA + j.target) * 11, jp.y + Math.sin(parentA + j.target) * 11); ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      if (ov.forces && j) {
        const tq = j.maxT > 0 ? j.torque / j.maxT : 0;
        ctx.strokeStyle = tq >= 0 ? `rgba(139,184,174,${0.4 + Math.abs(tq) * 0.6})` : `rgba(201,106,114,${0.4 + Math.abs(tq) * 0.6})`;
        ctx.lineWidth = 2;
        const r = s.rad * sc + 6;
        ctx.beginPath(); ctx.arc(jp.x, jp.y, r, -Math.PI / 2, -Math.PI / 2 + tq * Math.PI, tq < 0); ctx.stroke();
      }
    }
    if (ov.velocity && d.alive) {
      ctx.strokeStyle = 'rgba(200,221,118,0.8)'; ctx.lineWidth = 1;
      for (const s of segs) { const p = P(s.x, s.y); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + s.vx * 2, p.y + s.vy * 2); ctx.stroke(); }
    }
    if (ov.com) {
      const p = P(com.x, com.y);
      ctx.strokeStyle = 'rgba(215,165,104,0.9)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.moveTo(p.x - 7, p.y); ctx.lineTo(p.x + 7, p.y); ctx.moveTo(p.x, p.y - 7); ctx.lineTo(p.x, p.y + 7); ctx.stroke();
    }
    // scale bar: 10 units
    ctx.strokeStyle = 'rgba(141,150,159,0.6)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(12, H - 12); ctx.lineTo(12 + 10 * sc, H - 12); ctx.stroke();
    ctx.fillStyle = '#8D969F'; ctx.font = '9px "JetBrains Mono Variable", monospace'; ctx.fillText('10 u', 14, H - 17);
  }, [d, g, ov, hj]);

  if (!g || !d) return <div className="note">Waiting for anatomy data…</div>;
  return (
    <div>
      <canvas ref={ref} className="canvas-box" style={{ width: '100%', height: H }} />
      <div className="toggles">
        {(Object.keys(LABELS) as OverlayKey[]).map((k) => <button key={k} className={`chip ${ov[k] ? 'on' : ''}`} onClick={() => setOv({ ...ov, [k]: !ov[k] })}>{LABELS[k]}</button>)}
      </div>
      <div className="section">
        <div className="label"><span>Segments</span><span>{g.segments.length} · {g.architecture}</span></div>
        <table style={{ width: '100%', fontSize: 11, fontFamily: 'var(--mono)', borderCollapse: 'collapse' }}>
          <thead><tr style={{ color: 'var(--muted)', textAlign: 'right' }}><td style={{ textAlign: 'left' }}>#</td><td>len</td><td>rad</td><td>mass</td><td>range°</td><td>motor</td><td>aniso</td></tr></thead>
          <tbody>
            {g.segments.map((s, i) => (
              <tr key={s.id} style={{ textAlign: 'right', color: i === hj ? 'var(--neural)' : 'var(--text)', cursor: i ? 'pointer' : 'default' }} onClick={() => i && set({ highlightJoint: i === hj ? -1 : i })}>
                <td style={{ textAlign: 'left', color: 'var(--muted)' }}>{i === 0 ? 'H' : i}{s.mirrorOf !== -1 ? '′' : ''}</td>
                <td>{s.length.toFixed(1)}</td><td>{s.radius.toFixed(1)}</td><td>{segmentMass(s).toFixed(2)}</td>
                <td>{i ? (s.range * 57.3).toFixed(0) : '—'}</td><td>{i ? s.strength.toFixed(2) : '—'}</td><td>{s.aniso.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="note" style={{ marginTop: 6 }}>H = head (sensors and mouth). ′ = bilaterally mirrored segment. Anisotropy is the ratio of sideways to lengthwise ground resistance, which is what lets body undulation generate thrust. Click a row to highlight the joint.</div>
      </div>
    </div>
  );
}

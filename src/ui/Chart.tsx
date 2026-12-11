import { useMemo, useRef, useState } from 'react';

export interface Series { values: number[]; t: number[]; color: string; label: string; dashed?: boolean }
export interface Annotation { t: number; label: string; color?: string }

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

function fmt(v: number) {
  const a = Math.abs(v);
  if (a >= 10000) return (v / 1000).toFixed(0) + 'k';
  if (a >= 1000) return (v / 1000).toFixed(1) + 'k';
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

/** Axis labels: like fmt, without trailing zeros (0, 2.5, 20, 1.5k). */
function fmtTick(v: number) {
  return fmt(v).replace(/\.0+(k?)$/, '$1').replace(/(\.\d*?[1-9])0+(k?)$/, '$1$2');
}

function fmtT(t: number) {
  if (t >= 3600) return `${(t / 3600).toFixed(1)}h`;
  if (t >= 60) return `${Math.floor(t / 60)}m`;
  return `${t.toFixed(0)}s`;
}

/** Thin-line scientific chart with hover readout and event annotations. */
export function Chart({ series, height = 120, unit = '', annotations = [], range, stacked = false, minY }: { series: Series[]; height?: number; unit?: string; annotations?: Annotation[]; range?: [number, number]; stacked?: boolean; minY?: number }) {
  const W = 340, H = height, padL = 34, padR = 6, padT = 6, padB = 16;
  const ref = useRef<SVGSVGElement>(null);
  const [hx, setHx] = useState<number | null>(null);
  const { t0, t1, yMax, yMin, paths } = useMemo(() => {
    let t0 = Infinity, t1 = -Infinity, yMax = -Infinity, yMin = Infinity;
    for (const s of series) for (let i = 0; i < s.t.length; i++) { t0 = Math.min(t0, s.t[i]); t1 = Math.max(t1, s.t[i]); }
    if (range) { t0 = Math.max(t0, range[0]); t1 = Math.min(t1, range[1]); }
    if (!isFinite(t0) || t1 <= t0) { t0 = 0; t1 = 1; }
    const stackBase = stacked ? new Map<number, number>() : null;
    const visible = series.map((s) => {
      const pts: [number, number][] = [];
      for (let i = 0; i < s.t.length; i++) {
        if (s.t[i] < t0 || s.t[i] > t1) continue;
        let v = s.values[i];
        if (stackBase) { const b = stackBase.get(i) ?? 0; v += b; stackBase.set(i, v); }
        pts.push([s.t[i], v]);
        yMax = Math.max(yMax, v); yMin = Math.min(yMin, v);
      }
      return pts;
    });
    if (!isFinite(yMax)) { yMax = 1; yMin = 0; }
    yMin = minY !== undefined ? Math.min(minY, yMin) : yMin >= 0 ? 0 : -niceMax(-yMin);
    yMax = niceMax(Math.max(yMax, yMin + 1e-6));
    const X = (t: number) => padL + ((t - t0) / (t1 - t0)) * (W - padL - padR);
    const Y = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB);
    const paths = visible.map((pts, si) => {
      if (!pts.length) return '';
      let d = '';
      pts.forEach(([t, v], i) => { d += `${i ? 'L' : 'M'}${X(t).toFixed(1)},${Y(v).toFixed(1)}`; });
      if (stacked) {
        const prev = si > 0 ? visible[si - 1] : null;
        if (prev && prev.length === pts.length) for (let i = prev.length - 1; i >= 0; i--) d += `L${X(prev[i][0]).toFixed(1)},${Y(prev[i][1]).toFixed(1)}`;
        else d += `L${X(pts[pts.length - 1][0]).toFixed(1)},${Y(yMin)}L${X(pts[0][0]).toFixed(1)},${Y(yMin)}`;
        d += 'Z';
      }
      return d;
    });
    return { t0, t1, yMax, yMin, paths };
  }, [series, range, H, stacked, minY]);
  const X = (t: number) => padL + ((t - t0) / (t1 - t0)) * (W - padL - padR);
  const Y = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB);
  const hoverT = hx !== null ? t0 + ((hx - padL) / (W - padL - padR)) * (t1 - t0) : null;
  const readout = hoverT !== null ? series.map((s) => {
    let best = -1, bd = Infinity;
    for (let i = 0; i < s.t.length; i++) { const d = Math.abs(s.t[i] - hoverT); if (d < bd) { bd = d; best = i; } }
    return best >= 0 ? { label: s.label, v: s.values[best], color: s.color, t: s.t[best] } : null;
  }).filter(Boolean) as { label: string; v: number; color: string; t: number }[] : [];
  return (
    <div style={{ position: 'relative' }}>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="chart"
        style={{ height: H }}
        preserveAspectRatio="none"
        onMouseMove={(e) => { const r = ref.current!.getBoundingClientRect(); const x = ((e.clientX - r.left) / r.width) * W; setHx(x >= padL && x <= W - padR ? x : null); }}
        onMouseLeave={() => setHx(null)}
      >
        {[0, 0.5, 1].map((f) => {
          const v = yMin + (yMax - yMin) * f;
          return <g key={f}><line x1={padL} x2={W - padR} y1={Y(v)} y2={Y(v)} stroke="#1C2228" strokeWidth="0.6" /><text x={padL - 4} y={Y(v) + 3} textAnchor="end" fontSize="8.5" fill="#535D68" fontFamily="JetBrains Mono Variable, monospace">{fmtTick(v)}</text></g>;
        })}
        <text x={padL} y={H - 4} fontSize="8.5" fill="#535D68" fontFamily="JetBrains Mono Variable, monospace">{fmtT(t0)}</text>
        <text x={W - padR} y={H - 4} textAnchor="end" fontSize="8.5" fill="#535D68" fontFamily="JetBrains Mono Variable, monospace">{fmtT(t1)}</text>
        {unit && <text x={(W + padL) / 2} y={H - 4} textAnchor="middle" fontSize="8.5" fill="#535D68">{unit}</text>}
        {annotations.filter((a) => a.t >= t0 && a.t <= t1).map((a, i) => (
          <g key={i}><line x1={X(a.t)} x2={X(a.t)} y1={padT} y2={H - padB} stroke={a.color ?? '#C96A72'} strokeWidth="0.7" strokeDasharray="2 2" opacity="0.7" /><title>{a.label}</title></g>
        ))}
        {paths.map((d, i) => d && (
          stacked
            ? <path key={i} d={d} fill={series[i].color} fillOpacity="0.35" stroke={series[i].color} strokeWidth="0.6" />
            : <path key={i} d={d} fill="none" stroke={series[i].color} strokeWidth="1.1" strokeDasharray={series[i].dashed ? '3 2' : undefined} vectorEffect="non-scaling-stroke" />
        ))}
        {hx !== null && <line x1={hx} x2={hx} y1={padT} y2={H - padB} stroke="#535D68" strokeWidth="0.6" />}
      </svg>
      {readout.length > 0 && (
        <div style={{ position: 'absolute', top: 2, right: 6, background: 'rgba(17,20,24,0.92)', border: '1px solid #262C33', borderRadius: 3, padding: '3px 6px', fontSize: 10.5, fontFamily: 'var(--mono)', pointerEvents: 'none', maxHeight: H - 8, overflow: 'hidden' }}>
          <div style={{ color: '#8D969F' }}>t={fmtT(readout[0].t)}</div>
          {readout.slice(0, 6).map((r) => <div key={r.label} style={{ color: r.color }}>{r.label}: {fmt(r.v)}</div>)}
        </div>
      )}
    </div>
  );
}

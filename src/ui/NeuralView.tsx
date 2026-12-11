import { useEffect, useRef, useState } from 'react';
import { client } from '../client';
import { useStore } from '../store';
import { INPUT_DESCRIPTIONS, OUTPUT_DESCRIPTIONS, Genome } from '../sim/genome';

interface Node { kind: 'in' | 'hid' | 'out'; idx: number; x: number; y: number; label: string }

const POS = [139, 184, 174];
const NEG = [201, 106, 114];

function shortLabel(l: string, g: Genome): string {
  if (/^a\d+$/.test(l)) { const i = g.segments.findIndex((s) => s.id === +l.slice(1)); return `θ${i}`; }
  if (/^m\d+$/.test(l)) { const i = g.segments.findIndex((s) => s.id === +l.slice(1)); return `J${i}`; }
  return l;
}

function describe(l: string, g: Genome, kind: 'in' | 'out'): string {
  if (/^a\d+$/.test(l)) { const i = g.segments.findIndex((s) => s.id === +l.slice(1)); return `Proprioception: joint ${i} angle`; }
  if (/^m\d+$/.test(l)) { const i = g.segments.findIndex((s) => s.id === +l.slice(1)); return `Motor target: joint ${i}`; }
  return (kind === 'in' ? INPUT_DESCRIPTIONS[l] : OUTPUT_DESCRIPTIONS[l]) ?? l;
}

export function NeuralView({ compact = false }: { compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const detail = useStore((s) => s.detail);
  const g = useStore((s) => s.detailGenome);
  const parent = useStore((s) => s.detailParent);
  const neuralPaused = useStore((s) => s.neuralPaused);
  const set = useStore((s) => s.set);
  const [hover, setHover] = useState<Node | null>(null);
  const [pinned, setPinned] = useState<Node | null>(null);
  const histRef = useRef<number[]>([]);
  const nodesRef = useRef<Node[]>([]);
  const [showRec, setShowRec] = useState(true);
  const [showDiff, setShowDiff] = useState(true);

  const W = 328;
  const NI = g?.brain.inLabels.length ?? 0, NH = g?.brain.hiddenIds.length ?? 0, NO = g?.brain.outLabels.length ?? 0;
  const rowH = compact ? 8 : 10.5;
  const H = Math.max(NI, NO, NH * 1.6) * rowH + 24;

  // activation history for the focused neuron
  const focus = pinned ?? hover;
  useEffect(() => {
    if (!detail || !focus) return;
    const arr = focus.kind === 'in' ? detail.inputs : focus.kind === 'hid' ? detail.hidden : detail.outputs;
    const v = arr[focus.idx];
    if (v === undefined) return;
    histRef.current.push(v);
    if (histRef.current.length > 150) histRef.current.shift();
  }, [detail, focus]);
  useEffect(() => { histRef.current = []; }, [focus?.kind, focus?.idx, g]);

  useEffect(() => {
    const c = ref.current;
    if (!c || !g || !detail || !detail.alive || !detail.inputs.length) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr;
    c.style.height = H + 'px';
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const b = g.brain;
    const xIn = 52, xHid = W / 2, xOut = W - 46;
    const nodes: Node[] = [];
    const yIn = (i: number) => 12 + i * ((H - 24) / Math.max(1, NI - 1));
    const yHid = (i: number) => 12 + (H - 24) * ((i + 0.5) / NH);
    const yOut = (i: number) => 12 + i * ((H - 24) / Math.max(1, NO - 1));
    for (let i = 0; i < NI; i++) nodes.push({ kind: 'in', idx: i, x: xIn, y: yIn(i), label: b.inLabels[i] });
    for (let i = 0; i < NH; i++) nodes.push({ kind: 'hid', idx: i, x: xHid, y: yHid(i), label: `h${b.hiddenIds[i]}` });
    for (let i = 0; i < NO; i++) nodes.push({ kind: 'out', idx: i, x: xOut, y: yOut(i), label: b.outLabels[i] });
    nodesRef.current = nodes;
    const inp = detail.inputs, hid = detail.hidden, out = detail.outputs;
    const f = focus;
    const t = performance.now() / 1000;

    // parent comparison maps
    const pHid = parent ? new Map(parent.brain.hiddenIds.map((id, i) => [id, i])) : null;
    const pIn = parent ? new Map(parent.brain.inLabels.map((l, i) => [l, i])) : null;
    const pOut = parent ? new Map(parent.brain.outLabels.map((l, i) => [l, i])) : null;
    const changed = (kind: 'in' | 'out', h: number, i: number): number => {
      if (!parent || !pHid || !showDiff) return 0;
      const ph = pHid.get(b.hiddenIds[h]);
      if (ph === undefined) return 2; // new neuron
      const PNI = parent.brain.inLabels.length, PH = parent.brain.hiddenIds.length;
      if (kind === 'in') {
        const pi = pIn!.get(b.inLabels[i]);
        if (pi === undefined) return 2;
        const was = parent.brain.mIn[ph * PNI + pi], now = b.mIn[h * NI + i];
        if (was !== now) return 2;
        return Math.abs(parent.brain.wIn[ph * PNI + pi] - b.wIn[h * NI + i]) > 0.02 ? 1 : 0;
      }
      const po = pOut!.get(b.outLabels[i]);
      if (po === undefined) return 2;
      return Math.abs(parent.brain.wOut[po * PH + ph] - b.wOut[i * NH + h]) > 0.02 ? 1 : 0;
    };

    const line = (x0: number, y0: number, x1: number, y1: number, w: number, act: number, hl: boolean, diff: number) => {
      const col = w >= 0 ? POS : NEG;
      const strength = Math.min(1, Math.abs(w) / 2.5);
      let a = 0.05 + strength * 0.25 * (0.35 + 0.65 * Math.min(1, Math.abs(act)));
      if (f) a = hl ? 0.25 + strength * 0.6 : a * 0.25;
      ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${a})`;
      ctx.lineWidth = 0.4 + strength * 1.2;
      if (diff === 2) ctx.setLineDash([2, 2]);
      ctx.beginPath();
      const mx = (x0 + x1) / 2;
      ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(mx, y0, mx, y1, x1, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      if (diff >= 1 && showDiff) {
        ctx.fillStyle = 'rgba(170,160,238,0.7)';
        ctx.beginPath(); ctx.arc(mx, (y0 + y1) / 2, 1.1, 0, Math.PI * 2); ctx.fill();
      }
      // travelling pulse on strongly active connections
      const flow = Math.abs(act) * strength;
      if (!neuralPaused && flow > 0.35 && !f) {
        const p = (t * 0.8 + (x0 + y0 * 0.37 + y1 * 0.11) * 0.013) % 1;
        const u = 1 - p;
        const px = u * u * u * x0 + 3 * u * u * p * mx + 3 * u * p * p * mx + p * p * p * x1;
        const py = u * u * u * y0 + 3 * u * u * p * y0 + 3 * u * p * p * y1 + p * p * p * y1;
        ctx.fillStyle = `rgba(170,160,238,${0.25 + flow * 0.5})`;
        ctx.beginPath(); ctx.arc(px, py, 1.2, 0, Math.PI * 2); ctx.fill();
      }
    };

    // input -> hidden
    for (let h = 0; h < NH; h++) for (let i = 0; i < NI; i++) {
      if (!b.mIn[h * NI + i]) continue;
      const w = b.wIn[h * NI + i];
      const hl = !!f && ((f.kind === 'in' && f.idx === i) || (f.kind === 'hid' && f.idx === h));
      line(xIn + 4, yIn(i), xHid - 4, yHid(h), w, inp[i] * w, hl, changed('in', h, i));
    }
    // hidden -> output
    for (let o = 0; o < NO; o++) for (let h = 0; h < NH; h++) {
      const w = b.wOut[o * NH + h];
      if (Math.abs(w) < 0.15) continue;
      const hl = !!f && ((f.kind === 'out' && f.idx === o) || (f.kind === 'hid' && f.idx === h));
      line(xHid + 4, yHid(h), xOut - 4, yOut(o), w, hid[h] * w, hl, changed('out', h, o));
    }
    // recurrent: arcs on the right side of the hidden column
    if (showRec) {
      for (let i = 0; i < NH; i++) for (let j = 0; j < NH; j++) {
        if (!b.mRec[i * NH + j]) continue;
        const w = b.wRec[i * NH + j];
        const y0 = yHid(j), y1 = yHid(i);
        const hl = !!f && f.kind === 'hid' && (f.idx === i || f.idx === j);
        const col = w >= 0 ? POS : NEG;
        ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${f ? (hl ? 0.7 : 0.05) : 0.18})`;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        if (i === j) { ctx.arc(xHid + 7, y0, 3.5, 0, Math.PI * 2); }
        else { const r = Math.abs(y1 - y0) / 2; ctx.ellipse(xHid, (y0 + y1) / 2, Math.min(30, 6 + r * 0.25), r, 0, -Math.PI / 2, Math.PI / 2, y1 < y0); }
        ctx.stroke();
      }
    }
    // nodes
    ctx.font = `${compact ? 8 : 9}px "JetBrains Mono Variable", ui-monospace, monospace`;
    ctx.textBaseline = 'middle';
    for (const n of nodes) {
      const v = n.kind === 'in' ? inp[n.idx] : n.kind === 'hid' ? hid[n.idx] : out[n.idx];
      const a = Math.min(1, Math.abs(v ?? 0));
      const isF = f && f.kind === n.kind && f.idx === n.idx;
      const newNeuron = n.kind === 'hid' && pHid && showDiff && !pHid.has(b.hiddenIds[n.idx]);
      const r = n.kind === 'hid' ? 3.6 : 2.8;
      ctx.fillStyle = `rgba(${v >= 0 ? '200,214,220' : '210,160,166'},${0.15 + a * 0.85})`;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = isF ? 'rgba(170,160,238,1)' : newNeuron ? 'rgba(170,160,238,0.8)' : 'rgba(83,93,104,0.9)';
      ctx.lineWidth = isF ? 1.4 : 0.7;
      ctx.stroke();
      if (n.kind === 'in') { ctx.fillStyle = isF ? '#E4E8ED' : '#6b7682'; ctx.textAlign = 'right'; ctx.fillText(shortLabel(n.label, g), n.x - 7, n.y); }
      if (n.kind === 'out') { ctx.fillStyle = isF ? '#E4E8ED' : '#8D969F'; ctx.textAlign = 'left'; ctx.fillText(shortLabel(n.label, g), n.x + 7, n.y); }
    }
  }, [detail, g, parent, focus, H, NI, NH, NO, compact, neuralPaused, showRec, showDiff]);

  const nodeAt = (e: React.MouseEvent) => {
    const r = (e.target as HTMLCanvasElement).getBoundingClientRect();
    const x = (e.clientX - r.left) * (W / r.width), y = e.clientY - r.top;
    let best: Node | null = null, bd = 9;
    for (const n of nodesRef.current) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } }
    return best;
  };

  if (!g || !detail) return <div className="note">Waiting for neural data…</div>;
  if (!detail.alive) return <div className="note">This specimen is no longer alive. Its genome (including network weights) is preserved in the Genome tab.</div>;
  const b = g.brain;
  const info = focus ? (() => {
    const kind = focus.kind;
    const arr = kind === 'in' ? detail.inputs : kind === 'hid' ? detail.hidden : detail.outputs;
    let incoming = 0, outgoing = 0, bias: number | null = null;
    if (kind === 'in') { for (let h = 0; h < NH; h++) outgoing += b.mIn[h * NI + focus.idx]; }
    if (kind === 'hid') {
      for (let i = 0; i < NI; i++) incoming += b.mIn[focus.idx * NI + i];
      for (let j = 0; j < NH; j++) incoming += b.mRec[focus.idx * NH + j];
      outgoing = NO; for (let j = 0; j < NH; j++) outgoing += b.mRec[j * NH + focus.idx];
      bias = b.bH[focus.idx];
    }
    if (kind === 'out') { incoming = NH; bias = b.bO[focus.idx]; }
    const label = kind === 'hid' ? `Hidden neuron h${b.hiddenIds[focus.idx]}` : describe(focus.label, g, kind === 'in' ? 'in' : 'out');
    return { id: kind === 'hid' ? `h${b.hiddenIds[focus.idx]}` : focus.label, kind: kind === 'in' ? 'Sensory input' : kind === 'hid' ? 'Hidden (recurrent, tanh)' : 'Motor / actuator output (tanh)', act: arr[focus.idx], bias, incoming, outgoing, label };
  })() : null;

  return (
    <div>
      <canvas
        ref={ref}
        className="canvas-box"
        style={{ width: '100%', cursor: 'pointer' }}
        onMouseMove={(e) => setHover(nodeAt(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const n = nodeAt(e);
          setPinned(n && pinned && n.kind === pinned.kind && n.idx === pinned.idx ? null : n);
          if (!n) { set({ highlightJoint: -1, highlightSensor: null }); return; }
          if (n.kind === 'out' && /^m\d+$/.test(n.label)) {
            const idx = g.segments.findIndex((s) => s.id === +n.label.slice(1));
            set({ highlightJoint: idx, highlightSensor: null });
          } else if (n.kind === 'in') set({ highlightSensor: n.label, highlightJoint: -1 });
          else set({ highlightJoint: -1, highlightSensor: null });
        }}
      />
      <div className="toggles">
        <button className={`chip ${neuralPaused ? 'on' : ''}`} onClick={() => { set({ neuralPaused: !neuralPaused }); client().send({ type: 'neuralPaused', paused: !neuralPaused }); }}>{neuralPaused ? 'Resume visualiser' : 'Freeze visualiser'}</button>
        <button className={`chip ${showRec ? 'on' : ''}`} onClick={() => setShowRec(!showRec)}>Recurrent</button>
        {parent && <button className={`chip ${showDiff ? 'on' : ''}`} onClick={() => setShowDiff(!showDiff)}>Changes vs parent</button>}
      </div>
      {info ? (
        <div className="card" style={{ marginTop: 6 }}>
          <div className="rows" style={{ fontSize: 11.5, rowGap: 3 }}>
            <span className="k">Neuron</span><span className="v">{info.id}</span>
            <span className="k">Type</span><span className="v" style={{ fontFamily: 'var(--sans)' }}>{info.kind}</span>
            <span className="k">Role</span><span className="v" style={{ fontFamily: 'var(--sans)', maxWidth: 190 }}>{info.label}</span>
            <span className="k">Activation</span><span className="v">{info.act?.toFixed(3)}</span>
            {info.bias !== null && <><span className="k">Bias</span><span className="v">{info.bias.toFixed(3)}</span></>}
            <span className="k">Incoming / outgoing</span><span className="v">{info.incoming} / {info.outgoing}</span>
          </div>
          <Spark data={histRef.current} />
          <div className="note" style={{ marginTop: 4 }}>{pinned ? 'Pinned. Click again to release.' : 'Click to pin.'} {focus?.kind === 'out' && /^m/.test(focus.label) ? 'Joint highlighted on the organism.' : ''}{focus?.kind === 'in' ? 'Sensory region shown in the world.' : ''}</div>
        </div>
      ) : (
        <div className="note">Inputs (left) → recurrent hidden layer → actuator outputs (right). Teal = positive weight, coral = negative; brightness = activation. Hover a neuron for details; click a motor output to highlight its joint, or a sensor to show its region.{parent && showDiff ? ' Violet marks connections that differ from the parent (dashed = added or toggled).' : ''}</div>
      )}
    </div>
  );
}

function Spark({ data }: { data: number[] }) {
  const w = 296, h = 34;
  if (data.length < 2) return <div style={{ height: h }} />;
  const pts = data.map((v, i) => `${(i / 149) * w},${h / 2 - v * (h / 2 - 2)}`).join(' ');
  return (
    <svg width="100%" viewBox={`0 0 ${w} ${h}`} style={{ marginTop: 6, display: 'block' }}>
      <line x1="0" x2={w} y1={h / 2} y2={h / 2} stroke="#1C2228" />
      <polyline points={pts} fill="none" stroke="#AAA0EE" strokeWidth="1" />
    </svg>
  );
}

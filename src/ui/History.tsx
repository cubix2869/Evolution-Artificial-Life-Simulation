import { useEffect, useMemo, useRef, useState } from 'react';
import { client } from '../client';
import { useStore } from '../store';
import { select } from '../actions';
import type { Milestone } from '../sim/protocol';
import type { SpeciesRecord } from '../sim/species';
import type { Genome, SegmentGene } from '../sim/genome';
import { specimenCode } from '../sim/genome';
import { GenomeThumb, restPose, drawSegs, fit } from './Anatomy';
import { Chart } from './Chart';
import { SERIES_INFO, SeriesKey } from '../sim/history';

interface LNode { id: number; parentId: number; generation: number; speciesId: number; born: number; died: number; cause: string | null; segments: number; mass: number; offspring: number; manual: boolean; hue: number; alive: boolean; depth: number; silhouette: number[][] }
interface LData { focus: number; rootId: number; nodes: LNode[]; ancestorIds: number[]; truncated: boolean }

export function HistoryPanel() {
  const [tab, setTab] = useState<'lineage' | 'species' | 'morphology' | 'traits'>('lineage');
  return (
    <div>
      <div className="seg" style={{ marginBottom: 14 }}>
        {(['lineage', 'species', 'morphology', 'traits'] as const).map((t) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{{ lineage: 'Family tree', species: 'Cluster tree', morphology: 'Morphological record', traits: 'Trait history' }[t]}</button>)}
      </div>
      {tab === 'lineage' && <Lineage />}
      {tab === 'species' && <SpeciesTree />}
      {tab === 'morphology' && <Morphology />}
      {tab === 'traits' && <Traits />}
    </div>
  );
}

function silhouetteGenome(sil: number[][]): Genome {
  const segments = sil.map(([parent, attach, restAngle, length, radius], i) => ({ id: i + 1, parent, attach, restAngle, length, radius, density: 1, range: 0.5, strength: 0.5, stiffness: 0.5, aniso: 4, mirrorOf: -1 } as SegmentGene));
  return { segments } as unknown as Genome;
}

function Lineage() {
  const selectedId = useStore((s) => s.selectedId);
  const hud = useStore((s) => s.hud);
  const [data, setData] = useState<LData | null>(null);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [minBorn, setMinBorn] = useState(0);
  const ref = useRef<HTMLCanvasElement>(null);
  const layoutRef = useRef<{ id: number; x: number; y: number }[]>([]);
  const target = selectedId;
  // with nothing selected, open on a notable living lineage rather than an empty panel
  useEffect(() => {
    if (useStore.getState().selectedId) return;
    client().request<{ id: number; reason: string } | null>({ type: 'interestTarget' }).then((t) => { if (t && !useStore.getState().selectedId) select(t.id); });
  }, []);

  useEffect(() => {
    if (!target) { setData(null); return; }
    const pull = () => client().request<LData | null>({ type: 'lineage', id: target, depth: 8 }).then(setData);
    pull();
    const t = setInterval(pull, 3000);
    return () => clearInterval(t);
  }, [target]);

  const layout = useMemo(() => {
    if (!data) return null;
    const kids = new Map<number, LNode[]>();
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    for (const n of data.nodes) { if (!byId.has(n.parentId) || n.id === data.rootId) continue; const l = kids.get(n.parentId); if (l) l.push(n); else kids.set(n.parentId, [n]); }
    const pos: { n: LNode; x: number; y: number; hidden: number }[] = [];
    let row = 0;
    const onPath = new Set([data.focus, ...data.ancestorIds]);
    const walk = (n: LNode, d: number) => {
      const ch = (kids.get(n.id) ?? []).filter((c) => c.born >= minBorn || onPath.has(c.id));
      ch.sort((a, b) => (onPath.has(b.id) ? 1 : 0) - (onPath.has(a.id) ? 1 : 0) || a.born - b.born);
      if (collapsed.has(n.id) || !ch.length) { pos.push({ n, x: d, y: row++, hidden: collapsed.has(n.id) ? countDesc(n.id) : 0 }); return; }
      const start = row;
      for (const c of ch) walk(c, d + 1);
      pos.push({ n, x: d, y: (start + row - 1) / 2, hidden: 0 });
    };
    const countDesc = (id: number): number => (kids.get(id) ?? []).reduce((s, c) => s + 1 + countDesc(c.id), 0);
    const root = byId.get(data.rootId);
    if (root) walk(root, 0);
    return { pos, rows: row, maxX: Math.max(0, ...pos.map((p) => p.x)), byId };
  }, [data, collapsed, minBorn]);

  useEffect(() => {
    const c = ref.current;
    if (!c || !layout || !data) return;
    const colW = 74, rowH = 22;
    const W = Math.max(700, (layout.maxX + 1) * colW + 80), H = Math.max(200, layout.rows * rowH + 30);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr; c.style.width = W + 'px'; c.style.height = H + 'px';
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const P = (x: number, y: number) => ({ x: 30 + x * colW, y: 16 + y * rowH });
    const pmap = new Map(layout.pos.map((p) => [p.n.id, p]));
    const onPath = new Set([data.focus, ...data.ancestorIds]);
    // links
    for (const p of layout.pos) {
      const parent = pmap.get(p.n.parentId);
      if (!parent) continue;
      const a = P(parent.x, parent.y), b = P(p.x, p.y);
      ctx.strokeStyle = onPath.has(p.n.id) && onPath.has(parent.n.id) ? 'rgba(139,184,174,0.8)' : `hsla(${p.n.hue},30%,55%,0.35)`;
      ctx.lineWidth = onPath.has(p.n.id) ? 1.4 : 0.8;
      ctx.beginPath(); ctx.moveTo(a.x + 6, a.y); ctx.bezierCurveTo(a.x + colW * 0.5, a.y, b.x - colW * 0.5, b.y, b.x - 6, b.y); ctx.stroke();
    }
    layoutRef.current = [];
    ctx.font = '9px "JetBrains Mono Variable", monospace';
    ctx.textBaseline = 'middle';
    for (const p of layout.pos) {
      const q = P(p.x, p.y);
      layoutRef.current.push({ id: p.n.id, x: q.x, y: q.y });
      const n = p.n;
      // specimen silhouette
      const segs = restPose(silhouetteGenome(n.silhouette));
      const f = fit(segs, 22, 16, 1);
      drawSegs(ctx, segs, q.x - 11 + f.cx, q.y - 8 + f.cy, f.scale, n.hue, 30, n.alive ? 64 : 40, { core: false, alpha: n.alive ? 1 : 0.6 });
      if (n.id === data.focus) { ctx.strokeStyle = 'rgba(139,184,174,1)'; ctx.lineWidth = 1; ctx.strokeRect(q.x - 13, q.y - 10, 26, 20); }
      if (n.manual) { ctx.fillStyle = '#D7A568'; ctx.fillRect(q.x - 13, q.y - 10, 3, 3); }
      ctx.fillStyle = n.alive ? '#8D969F' : '#535D68';
      ctx.fillText(`${n.id}${n.alive ? '' : ' †'}${p.hidden ? ` +${p.hidden}` : ''}`, q.x + 14, q.y);
    }
  }, [layout, data]);

  if (!selectedId) return (
    <div className="note">
      Select an organism (click it in the world) to trace its lineage from its founder to its living descendants.
      <div style={{ marginTop: 12 }}>
        <button className="chip" onClick={() => client().request<{ id: number; reason: string } | null>({ type: 'interestTarget' }).then((t) => { if (t) select(t.id); })}>Trace a notable living lineage</button>
      </div>
    </div>
  );
  if (!data) return <div className="note">Loading lineage…</div>;
  const focus = layout?.byId.get(data.focus);
  return (
    <div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
        <span className="dim" style={{ fontSize: 12 }}>{specimenCode(data.focus)} · {data.ancestorIds.length} ancestors shown{data.truncated ? ' · descendants truncated' : ''}</span>
        <span style={{ flex: 1 }} />
        <span className="label">Born after</span>
        <input type="range" min={0} max={Math.max(1, hud?.time ?? 1)} value={minBorn} onChange={(e) => setMinBorn(+e.target.value)} style={{ width: 140 }} />
        <span className="mono dim" style={{ fontSize: 11 }}>{minBorn.toFixed(0)}s</span>
      </div>
      <div className="tree-wrap" style={{ overflow: 'auto', maxHeight: 'calc(100vh - 260px)' }}>
        <canvas ref={ref} style={{ display: 'block', cursor: 'pointer' }}
          onClick={(e) => { const r = (e.target as HTMLCanvasElement).getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top; const hit = layoutRef.current.find((p) => Math.abs(p.x - x) < 14 && Math.abs(p.y - y) < 10); if (hit) select(hit.id); }}
          onDoubleClick={(e) => { const r = (e.target as HTMLCanvasElement).getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top; const hit = layoutRef.current.find((p) => Math.abs(p.x - x) < 14 && Math.abs(p.y - y) < 10); if (hit) { const s = new Set(collapsed); if (s.has(hit.id)) s.delete(hit.id); else s.add(hit.id); setCollapsed(s); } }} />
      </div>
      <div className="note" style={{ marginTop: 8 }}>Left to right follows parent → offspring (generation layout). Teal path: the selected organism's ancestry. † = deceased (preserved record). Amber corner = manually introduced. Click a node to inspect its preserved genome; double-click to collapse or expand its branch. Dead lineages without living descendants are pruned over time to bound memory.</div>
      {focus && <div className="note" style={{ marginTop: 4 }}>Focus: generation {focus.generation}, {focus.offspring} offspring, {focus.segments} segments.</div>}
    </div>
  );
}

function SpeciesTree() {
  const [list, setList] = useState<SpeciesRecord[] | null>(null);
  const [hist, setHist] = useState<{ t: number[]; species: Record<number, number>[] } | null>(null);
  const hud = useStore((s) => s.hud);
  const [showExtinct, setShowExtinct] = useState(true);
  useEffect(() => {
    const pull = () => {
      client().request<SpeciesRecord[]>({ type: 'request', what: 'species' }).then(setList);
      client().request<{ history: { t: number[]; species: Record<number, number>[] } }>({ type: 'request', what: 'history' }).then((d) => d && setHist(d.history));
    };
    pull();
    const t = setInterval(pull, 3000);
    return () => clearInterval(t);
  }, []);
  if (!list || !hud) return <div className="note">Loading clusters…</div>;
  const T = Math.max(1, hud.time);
  // order: depth-first by parent relation
  const kids = new Map<number, SpeciesRecord[]>();
  for (const s of list) { const l = kids.get(s.parentSpecies); if (l) l.push(s); else kids.set(s.parentSpecies, [s]); }
  const ordered: { s: SpeciesRecord; depth: number }[] = [];
  const walk = (pid: number, d: number) => { for (const s of (kids.get(pid) ?? []).sort((a, b) => a.founded - b.founded)) { if (showExtinct || !s.extinct) ordered.push({ s, depth: d }); walk(s.id, d + 1); } };
  walk(0, 0);
  const W = 700, rowH = 24, labelW = 190;
  const X = (t: number) => labelW + (t / T) * (W - labelW - 10);
  const byIdx = new Map(ordered.map((o, i) => [o.s.id, i]));
  return (
    <div>
      <div style={{ display: 'flex', gap: 12, marginBottom: 10, alignItems: 'center' }}>
        <span className="dim" style={{ fontSize: 12 }}>{list.filter((s) => !s.extinct).length} living · {list.filter((s) => s.extinct).length} extinct clusters</span>
        <span style={{ flex: 1 }} />
        <label className="check"><input type="checkbox" checked={showExtinct} onChange={(e) => setShowExtinct(e.target.checked)} />Show extinct</label>
      </div>
      <div className="tree-wrap" style={{ overflow: 'auto', maxHeight: 'calc(100vh - 280px)' }}>
        <svg width={W} height={ordered.length * rowH + 20} style={{ display: 'block' }}>
          {ordered.map(({ s, depth }, i) => {
            const y = 14 + i * rowH;
            const end = s.extinct ? s.extinctAt : T;
            const pi = byIdx.get(s.parentSpecies);
            const pops = hist ? hist.species.map((sp) => sp[s.id] ?? 0) : [];
            const pmax = Math.max(1, s.peak);
            const spark = hist ? hist.t.map((t, k) => `${X(t).toFixed(1)},${(y + 6 - (pops[k] / pmax) * 12).toFixed(1)}`).filter((_, k) => pops[k] > 0 || (k > 0 && pops[k - 1] > 0)).join(' ') : '';
            return (
              <g key={s.id}>
                {pi !== undefined && <path d={`M${X(s.founded)},${14 + pi * rowH} V${y}`} stroke={`hsla(${s.hue},30%,60%,0.5)`} strokeDasharray="2 2" fill="none" />}
                <text x={8 + depth * 8} y={y + 4} fontSize="11" fill={s.extinct ? '#535D68' : '#E4E8ED'}>{s.name}</text>
                <text x={labelW - 8} y={y + 4} fontSize="9.5" fill="#535D68" textAnchor="end" fontFamily="JetBrains Mono Variable, monospace">{s.extinct ? '†' : s.population} / {s.peak}</text>
                <line x1={X(s.founded)} x2={X(end)} y1={y} y2={y} stroke={`hsla(${s.hue},32%,64%,${s.extinct ? 0.35 : 0.9})`} strokeWidth="2" />
                {spark && <polyline points={spark} fill="none" stroke={`hsla(${s.hue},32%,64%,0.5)`} strokeWidth="0.8" />}
                <circle cx={X(s.founded)} cy={y} r="2.5" fill={`hsl(${s.hue},32%,64%)`} />
                {s.extinct && <line x1={X(end)} x2={X(end)} y1={y - 4} y2={y + 4} stroke="#535D68" />}
                <title>{`${s.name}\nfounded t=${s.founded.toFixed(0)}s (gen ${s.foundedGen})\npeak ${s.peak} · members ${s.totalMembers}\nmean lifespan ${s.deaths ? (s.sumLifespan / s.deaths).toFixed(0) : '—'}s · diversity ${s.diversity.toFixed(2)}\nmean mass ${s.avgMass.toFixed(2)} · segments ${s.avgSegments.toFixed(1)}`}</title>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="note" style={{ marginTop: 8 }}>Clusters are operational: an organism joins a cluster when its genetic distance (morphology, neural weights, biological parameters) to the cluster's representative is below the threshold. Branch points show which cluster a new one diverged from. This is genetic clustering of the simulated population, not a reconstructed phylogeny.</div>
    </div>
  );
}

function Morphology() {
  const [ms, setMs] = useState<Milestone[]>([]);
  const [anim, setAnim] = useState(false);
  const [frame, setFrame] = useState(0);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const pull = () => client().request<Milestone[]>({ type: 'request', what: 'milestones' }).then((m) => m && setMs(m.slice().sort((a, b) => a.gen - b.gen)));
    pull();
    const t = setInterval(pull, 4000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!anim || ms.length < 2) return;
    let raf = 0; const t0 = performance.now();
    const loop = () => { setFrame(((performance.now() - t0) / 1600) % ms.length); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [anim, ms.length]);
  useEffect(() => {
    const c = ref.current;
    if (!c || !anim || !ms.length) return;
    const W = 680, H = 220, dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // cross-fade between consecutive recorded representatives (no invented intermediates)
    const i = Math.floor(frame), f = frame - i;
    const a = ms[i], b = ms[(i + 1) % ms.length];
    const fade = Math.max(0, (f - 0.6) / 0.4);
    for (const [m, alpha] of [[a, 1 - fade], [b, fade]] as [Milestone, number][]) {
      if (alpha <= 0.01) continue;
      const segs = restPose(m.genome);
      const fi = fit(segs, W, H, 30);
      drawSegs(ctx, segs, fi.cx, fi.cy, Math.min(fi.scale, 5), m.genome.look.hue, 30, 62, { joints: true, alpha });
    }
    ctx.fillStyle = '#8D969F'; ctx.font = '11px "JetBrains Mono Variable", monospace';
    ctx.fillText(`Generation ${(fade > 0.5 ? b : a).gen} · ${specimenCode((fade > 0.5 ? b : a).orgId)}`, 12, 20);
  }, [frame, anim, ms]);
  if (!ms.length) return <div className="note">No recorded representatives yet.</div>;
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10, alignItems: 'center' }}>
        <span className="dim" style={{ fontSize: 12 }}>{ms.length} recorded representatives</span>
        <span style={{ flex: 1 }} />
        <button className={`chip ${anim ? 'on' : ''}`} onClick={() => setAnim(!anim)}>{anim ? 'Stop animation' : 'Animate sequence'}</button>
      </div>
      {anim && <canvas ref={ref} className="canvas-box" style={{ width: '100%', height: 220, marginBottom: 12 }} />}
      <div className="strip">
        {ms.map((m) => (
          <div key={m.gen} className="spec" onClick={() => select(m.orgId)} title="Inspect this specimen">
            <div className="g"><span>GEN {m.gen}</span><span>{Math.round(m.time)}s</span></div>
            <GenomeThumb genome={m.genome} hue={m.genome.look.hue} w={104} h={70} />
            <div className="g"><span>{m.genome.segments.length} seg</span><span>{m.genome.brain.hiddenIds.length} hid</span></div>
          </div>
        ))}
      </div>
      <div className="note" style={{ marginTop: 8 }}>Each card is the first actual organism recorded to reach that generation, shown in its genetic rest pose. The animation cross-fades between recorded specimens only; it does not invent intermediate forms.</div>
    </div>
  );
}

function Traits() {
  const [h, setH] = useState<{ t: number[]; data: Record<string, number[]> } | null>(null);
  useEffect(() => {
    const pull = () => client().request<{ history: { t: number[]; data: Record<string, number[]> } }>({ type: 'request', what: 'history' }).then((d) => d && setH(d.history));
    pull();
    const t = setInterval(pull, 3000);
    return () => clearInterval(t);
  }, []);
  if (!h) return null;
  const keys: [SeriesKey, string][] = [['avgMass', '#E4E8ED'], ['avgSegments', '#8D969F'], ['avgSpeed', '#8BB8AE'], ['efficiency', '#D7A568'], ['avgHidden', '#AAA0EE'], ['avgConnections', '#AAA0EE'], ['avgSensor', '#E4E8ED'], ['avgDiet', '#C96A72'], ['avgTempOpt', '#D7A568'], ['avgTempTol', '#D7A568']];
  return (
    <div className="grid2">
      {keys.map(([k, c]) => (
        <div className="card" key={k}>
          <h3><span>{SERIES_INFO[k].label}</span><span className="mono muted">{SERIES_INFO[k].unit}</span></h3>
          <Chart series={[{ t: h.t, values: h.data[k], color: c, label: SERIES_INFO[k].label }]} />
        </div>
      ))}
    </div>
  );
}

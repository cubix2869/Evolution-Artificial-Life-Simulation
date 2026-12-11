/// <reference lib="webworker" />
import { Simulation } from './engine';
import { Command, FieldsMsg, TerrainMsg, WorkerMsg } from './protocol';
import { KMAX } from './world';
import { serializeGenome } from './genome';
import { deleteMoment, listMoments, putMoment } from '../persistence/db';

/**
 * Simulation worker: owns the Simulation and runs fixed 1/60 s steps at the
 * requested speed multiplier. Faster speeds execute MORE fixed steps per real
 * second (never a larger timestep). If the requested speed cannot be sustained
 * the achieved speed is measured and reported.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;

let sim: Simulation | null = null;
let speed = 1;
let paused = true;
let carry = 0;
let last = performance.now();
let lastFrame = 0;
let lastFields = 0;
let lastDetail = 0;
let terrainVersion = -1;
let selected = 0;
let sentGenomeFor = 0;
let stepsWindow: number[] = [];
let neuralPaused = false;

function post(msg: WorkerMsg, transfer: Transferable[] = []) {
  ctx.postMessage(msg, transfer);
}

function sendTerrain() {
  if (!sim) return;
  const w = sim.world;
  const msg: TerrainMsg = {
    type: 'terrain', W: w.W, H: w.H, GW: w.GW, GH: w.GH, cell: 16,
    elev: w.elev.slice(), rock: w.rock.slice(), moist: w.moist.slice(), fert: w.fert.slice(),
    resist: w.resist.slice(), baseTemp: w.baseTemp.slice(), version: w.terrainVersion,
    waterLevel: w.waterLevel, seed: sim.settings.seed, style: w.settings.style,
  };
  terrainVersion = w.terrainVersion;
  post(msg, [msg.elev.buffer, msg.rock.buffer, msg.moist.buffer, msg.fert.buffer, msg.resist.buffer, msg.baseTemp.buffer]);
}

function sendFields() {
  if (!sim) return;
  const w = sim.world;
  const n = w.R.length;
  const R = new Uint8Array(n), M = new Uint8Array(n), tox = new Uint8Array(n), scent = new Uint8Array(n), K = new Uint8Array(n);
  const temp = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    R[i] = Math.min(255, (w.R[i] / (KMAX * 1.2)) * 255);
    K[i] = Math.min(255, (w.K[i] / (KMAX * 1.2)) * 255);
    M[i] = Math.min(255, (w.M[i] / (KMAX * 0.5)) * 255);
    tox[i] = Math.min(255, w.tox[i] * 255);
    scent[i] = Math.min(255, w.scent[i] * 80);
    temp[i] = Math.max(-127, Math.min(127, w.temperatureAt(i) * 100));
  }
  const msg: FieldsMsg = { type: 'fields', R, M, tox, temp, scent, K, waterLevel: w.waterLevel, daylight: w.daylight() };
  post(msg, [R.buffer, M.buffer, tox.buffer, temp.buffer, scent.buffer, K.buffer]);
}

function achieved(): { sps: number } {
  const now = performance.now();
  stepsWindow = stepsWindow.filter((t) => now - t < 1000);
  return { sps: stepsWindow.length };
}

function sendFrame() {
  if (!sim) return;
  const f = sim.buildFrame();
  const { sps } = achieved();
  const hud = sim.hud(paused ? 0 : speed, paused ? 0 : sps / 60, sps);
  post({ type: 'frame', time: sim.time, creatures: f.creatures, segments: f.segments, count: f.count, hud }, [f.creatures.buffer, f.segments.buffer]);
}

function sendDetail(force = false) {
  if (!sim || !selected) return;
  if (neuralPaused && !force) return;
  const includeGenome = sentGenomeFor !== selected;
  const d = sim.detail(selected, includeGenome);
  if (!d) { post({ type: 'detail', id: selected, alive: false } as never); return; }
  if (includeGenome) sentGenomeFor = selected;
  post(d);
}

// ------------------------------------------------------------ moments (replay)
/**
 * Snapshots taken when something significant happens (a new cluster, a body
 * form spreading, an extinction, a generation milestone), kept gzip-compressed
 * in memory for this session so the user can revisit them. Replay restores the
 * exact saved state; it never runs physics backwards.
 */
interface Moment { id: number; t: number; label: string; kind: string; run: string; gz: Blob | string }
const momentKey = (m: { run: string; t: number }) => m.run + '@' + m.t.toFixed(3);
const runOf = (s: Simulation) => s.settings.runId ?? s.settings.seed;
const persistOK = typeof indexedDB !== 'undefined';
let moments: Moment[] = [];
let momentId = 1;
let timelineSeen = 0;
let lastMomentT = -Infinity;
const MAX_MOMENTS = 10;
const MOMENT_GAP = 45; // simulated seconds between snapshots, at most

async function pack(text: string): Promise<Blob | string> {
  if (typeof CompressionStream === 'undefined') return text;
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
}
async function unpack(b: Blob | string): Promise<string> {
  return typeof b === 'string' ? b : new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

function resetMoments(keepRun?: string, upTo?: number) {
  moments = keepRun ? moments.filter((m) => m.run === keepRun && m.t <= (upTo ?? Infinity) + 1e-6) : [];
  timelineSeen = sim ? sim.timeline.length : 0;
  lastMomentT = moments.length ? moments[moments.length - 1].t : -Infinity;
  // after a page reload the in-memory list is empty: restore this run's moments from IndexedDB
  if (keepRun && persistOK) {
    const s = sim;
    listMoments(keepRun).then((stored) => {
      if (sim !== s) return;
      const have = new Set(moments.map(momentKey));
      for (const st of stored) {
        if (st.t > (upTo ?? Infinity) + 1e-6 || have.has(st.key)) continue;
        moments.push({ id: momentId++, t: st.t, label: st.label, kind: st.kind, run: st.run, gz: st.gz });
      }
      moments.sort((a, b) => a.t - b.t);
      while (moments.length > MAX_MOMENTS) moments.splice(1, 1);
      if (moments.length) lastMomentT = Math.max(lastMomentT, moments[moments.length - 1].t);
    }, () => {});
  }
}

function checkMoments() {
  if (!sim || sim.isLab) return;
  const tl = sim.timeline;
  if (timelineSeen > tl.length) timelineSeen = 0; // timeline was trimmed
  let pick: { label: string; kind: string } | null = null;
  for (let i = timelineSeen; i < tl.length; i++) {
    const e = tl[i];
    if (e.kind === 'species' || e.kind === 'innovation' || e.kind === 'extinction' || e.kind === 'milestone') pick = { label: e.label, kind: e.kind };
  }
  timelineSeen = tl.length;
  if (!pick || sim.time - lastMomentT < MOMENT_GAP) return;
  lastMomentT = sim.time;
  const m: Moment = { id: momentId++, t: sim.time, label: pick.label, kind: pick.kind, run: runOf(sim), gz: '' };
  const text = JSON.stringify(sim.serialize());
  pack(text).then((gz) => {
    m.gz = gz;
    if (persistOK && moments.includes(m)) putMoment({ key: momentKey(m), run: m.run, t: m.t, label: m.label, kind: m.kind, savedAt: Date.now(), gz }).catch(() => {});
  });
  moments.push(m);
  // keep the first moment and the most recent ones
  if (moments.length > MAX_MOMENTS) {
    const [gone] = moments.splice(1, 1);
    if (persistOK) deleteMoment(momentKey(gone)).catch(() => {});
  }
}

function loop() {
  const now = performance.now();
  const elapsed = Math.min(250, now - last);
  last = now;
  if (sim && !paused) {
    const max = speed < 0;
    const budgetMs = max ? 40 : 30;
    const target = max ? Infinity : (elapsed / 1000) * 60 * speed + carry;
    let steps = 0;
    const t0 = performance.now();
    while (steps < target - 0.999 || (max && performance.now() - t0 < budgetMs)) {
      if (!max && steps >= target) break;
      try {
        sim.step();
      } catch (e) {
        post({ type: 'error', message: `Simulation error: ${(e as Error).message}` });
        paused = true;
        break;
      }
      steps++;
      stepsWindow.push(performance.now());
      if (performance.now() - t0 > budgetMs) break;
    }
    if (!max) carry = Math.max(0, Math.min(10, target - steps));
  }
  if (sim) {
    checkMoments();
    if (sim.world.terrainVersion !== terrainVersion) sendTerrain();
    if (now - lastFrame > 15) { lastFrame = now; sendFrame(); }
    if (now - lastFields > 500) { lastFields = now; sendFields(); }
    if (now - lastDetail > 100) { lastDetail = now; sendDetail(); }
  }
  setTimeout(loop, 4);
}

function reply(reqId: number, data: unknown) {
  post({ type: 'reply', reqId, data });
}

ctx.onmessage = (ev: MessageEvent<Command>) => {
  const c = ev.data;
  try {
    switch (c.type) {
      case 'init':
        sim = new Simulation(c.settings);
        sim.settings.runId = sim.settings.seed + '-' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
        resetMoments();
        selected = 0; sentGenomeFor = 0; terrainVersion = -1;
        post({ type: 'ready', settings: sim.settings });
        sendTerrain(); sendFields(); sendFrame();
        break;
      case 'load':
        sim = Simulation.deserialize(c.state);
        // revisiting a moment (or loading an earlier save of the same run) keeps the moments before it
        resetMoments(runOf(sim), sim.time);
        selected = 0; sentGenomeFor = 0; terrainVersion = -1;
        post({ type: 'ready', settings: sim.settings });
        sendTerrain(); sendFields(); sendFrame();
        break;
      case 'speed': speed = c.speed; break;
      case 'pause': paused = c.paused; last = performance.now(); carry = 0; break;
      case 'select': selected = c.id; sentGenomeFor = 0; if (sim) sim.selectedId = c.id; sendDetail(true); break;
      case 'neuralPaused': neuralPaused = c.paused; break;
      case 'step':
        if (sim) { for (let i = 0; i < c.steps; i++) sim.step(); sendFrame(); sendDetail(true); }
        break;
      case 'pick': reply(c.reqId, sim ? sim.pick(c.x, c.y, c.radius) : 0); break;
      case 'paint': {
        if (!sim) break;
        const w = sim.world;
        switch (c.tool) {
          case 'resource': w.paintResource(c.x, c.y, c.radius, c.amount, c.falloff); break;
          case 'clear': w.paintResource(c.x, c.y, c.radius, -c.amount, c.falloff); break;
          case 'rock': w.paintRock(c.x, c.y, c.radius, true); break;
          case 'erase': w.paintRock(c.x, c.y, c.radius, false); break;
          case 'heat': w.paintTemperature(c.x, c.y, c.radius, c.amount); break;
          case 'cold': w.paintTemperature(c.x, c.y, c.radius, -c.amount); break;
          case 'dense': w.paintResistance(c.x, c.y, c.radius, c.amount); break;
        }
        if (c.log) {
          const label = { resource: 'Resource brush', clear: 'Resource removal', rock: 'Obstacle brush', erase: 'Obstacle removal', heat: 'Heat brush', cold: 'Cold brush', dense: 'Terrain resistance brush' }[c.tool];
          sim.intervention(label, `stroke r=${c.radius.toFixed(0)}`, c.x, c.y);
        }
        break;
      }
      case 'spawn': {
        if (!sim) break;
        const out = sim.spawn(c.kind, c.x, c.y, { sourceId: c.sourceId, genome: c.genome, arch: c.arch, count: c.count, label: c.label });
        if (out.length === 1) { /* nothing */ }
        break;
      }
      case 'event': if (sim) sim.triggerEvent(c.event, c.x, c.y, c.radius ?? 160, true); break;
      case 'bookmark':
        if (sim) { if (c.on) sim.ancestry.bookmarked.add(c.id); else sim.ancestry.bookmarked.delete(c.id); sentGenomeFor = 0; }
        break;
      case 'setting': if (sim) sim.setSetting(c.key, c.value); break;
      case 'measure': reply(c.reqId, sim ? sim.measure(c.x, c.y, c.radius) : null); break;
      case 'region': reply(c.reqId, sim ? sim.region(c.x0, c.y0, c.x1, c.y1) : null); break;
      case 'moment': {
        const m = moments.find((x) => x.id === c.id);
        if (!m || !m.gz) { reply(c.reqId, null); break; }
        const reqId = c.reqId;
        unpack(m.gz).then((txt) => reply(reqId, JSON.parse(txt)), (e) => reply(reqId, { error: String(e) }));
        break;
      }
      case 'interestTarget': reply(c.reqId, sim ? sim.interestingTarget() : null); break;
      case 'record': {
        if (!sim) { reply(c.reqId, null); break; }
        const r = sim.ancestry.get(c.id);
        const live = sim.byId.get(c.id);
        reply(c.reqId, r ? { ...r, genome: live ? serializeGenome(live.genome) : r.genome, alive: !!live } : null);
        break;
      }
      case 'lineage': {
        if (!sim) { reply(c.reqId, null); break; }
        reply(c.reqId, lineageData(sim, c.id, c.depth ?? 6));
        break;
      }
      case 'request': {
        if (!sim) { reply(c.reqId, null); break; }
        switch (c.what) {
          case 'save': reply(c.reqId, sim.serialize()); break;
          case 'history': reply(c.reqId, { history: sim.history.serialize(), timeline: sim.timeline, species: sim.species.list.map(stripRep) }); break;
          case 'species': reply(c.reqId, sim.species.list); break;
          case 'timeline': reply(c.reqId, { timeline: sim.timeline, interventions: sim.interventions }); break;
          case 'milestones': reply(c.reqId, sim.milestones); break;
          case 'moments': reply(c.reqId, moments.filter((m) => m.gz).map(({ id, t, label, kind }) => ({ id, t, label, kind }))); break;
          case 'lab': reply(c.reqId, { stats: sim.labStats, bestEver: sim.labBestEver, generation: sim.labGeneration, settings: sim.settings.lab, timer: sim.labTimer }); break;
          case 'specimens': {
            const list = Array.from(sim.ancestry.bookmarked).map((id) => {
              const live = sim!.byId.get(id);
              const r = sim!.ancestry.get(id);
              return r ? { ...r, genome: live ? serializeGenome(live.genome) : r.genome, alive: !!live } : null;
            }).filter(Boolean);
            reply(c.reqId, list);
            break;
          }
          case 'diagnostics': reply(c.reqId, {
            physMs: sim.physMs, neuralMs: sim.neuralMs, organisms: sim.organisms.length,
            bodies: sim.organisms.reduce((s, o) => s + o.body.n, 0), records: sim.ancestry.records.size,
            historyPoints: sim.history.t.length, historyInterval: sim.history.interval, ledger: sim.ledger,
            stepsPerSec: achieved().sps, time: sim.time, steps: sim.stepCount,
          }); break;
        }
        break;
      }
    }
  } catch (e) {
    post({ type: 'error', message: (e as Error).message });
    if ('reqId' in c) reply((c as { reqId: number }).reqId, { error: (e as Error).message });
  }
};

function stripRep<T extends { representative: unknown }>(s: T) {
  return { ...s, representative: undefined };
}

/** Ancestors (up the chain) plus a bounded descendant subtree around an organism. */
function lineageData(sim: Simulation, id: number, depth: number) {
  const a = sim.ancestry;
  const focus = a.get(id);
  if (!focus) return null;
  const ancestors = a.lineage(id).slice(1, 40);
  const nodes: unknown[] = [];
  const pack = (r: NonNullable<ReturnType<typeof a.get>>, d: number) => ({
    id: r.id, parentId: r.parentId, generation: r.generation, speciesId: r.speciesId, born: r.born, died: r.died,
    cause: r.cause, segments: r.segments, mass: r.mass, offspring: r.offspring, manual: r.manual, hue: sim.species.byId.get(r.speciesId)?.hue ?? r.hue,
    alive: sim.byId.has(r.id), depth: d, silhouette: r.genome.segments.map((s) => [s.parent, s.attach, s.restAngle, s.length, s.radius]),
  });
  // root of displayed tree: the oldest ancestor shown
  const root = ancestors.length ? ancestors[ancestors.length - 1] : focus;
  const queue: { r: NonNullable<ReturnType<typeof a.get>>; d: number }[] = [{ r: root, d: 0 }];
  let count = 0;
  const maxDepth = ancestors.length + depth;
  while (queue.length && count < 600) {
    const { r, d } = queue.shift()!;
    nodes.push(pack(r, d));
    count++;
    if (d >= maxDepth) continue;
    for (const cid of a.children.get(r.id) ?? []) {
      const c = a.get(cid);
      if (c) queue.push({ r: c, d: d + 1 });
    }
  }
  return { focus: id, rootId: root.id, nodes, ancestorIds: ancestors.map((x) => x.id), truncated: queue.length > 0 };
}

loop();

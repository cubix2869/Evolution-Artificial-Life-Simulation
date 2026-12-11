/// <reference lib="webworker" />
import { Simulation } from './engine';

/**
 * Counterfactual branch worker. Runs a second experiment headless (no frames,
 * no rendering) and keeps it at the same simulated time as the main
 * experiment, so both branches of a fork can be compared as they develop.
 * Because the simulation is deterministic, branch A here is exactly what the
 * original experiment would have done without the change made in branch B.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;
let sim: Simulation | null = null;
let target = 0;
let lastReport = 0;

export type ShadowCmd = { type: 'load'; state: unknown } | { type: 'target'; time: number };
export type ShadowMsg =
  | { type: 'history'; time: number; population: number; species: number; history: ReturnType<Simulation['history']['serialize']>; settings: Simulation['settings'] }
  | { type: 'error'; message: string };

ctx.onmessage = (e: MessageEvent<ShadowCmd>) => {
  const c = e.data;
  try {
    if (c.type === 'load') { sim = Simulation.deserialize(c.state); target = sim.time; report(); }
    else if (c.type === 'target') target = c.time;
  } catch (err) {
    ctx.postMessage({ type: 'error', message: (err as Error).message } satisfies ShadowMsg);
  }
};

function report() {
  if (!sim) return;
  ctx.postMessage({
    type: 'history', time: sim.time, population: sim.organisms.length, species: sim.species.living().length,
    history: sim.history.serialize(), settings: sim.settings,
  } satisfies ShadowMsg);
}

function loop() {
  if (sim) {
    const t0 = performance.now();
    // budget: at most ~40 ms of work per slice, never past the main experiment's time
    while (sim.time + 1e-9 < target && performance.now() - t0 < 40) sim.step();
    if (performance.now() - lastReport > 1000) { lastReport = performance.now(); report(); }
  }
  if (sim && sim.time < target) channel.port2.postMessage(0); // immediate (setTimeout(0) is clamped to >=4 ms)
  else setTimeout(loop, 50);
}
const channel = new MessageChannel();
channel.port1.onmessage = loop;
loop();

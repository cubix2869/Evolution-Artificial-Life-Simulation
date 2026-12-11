import { useStore } from './store';
import type { ShadowMsg } from './sim/shadow';

/**
 * Main-thread side of a counterfactual fork: branch A runs in a headless
 * worker that follows the main experiment's simulated time.
 */
let worker: Worker | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

export function startBranch(state: unknown, label: string) {
  stopBranch();
  worker = new Worker(new URL('./sim/shadow.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<ShadowMsg>) => {
    const m = e.data;
    if (m.type === 'error') { useStore.getState().toast(`Branch A stopped: ${m.message}`, 'error'); stopBranch(); return; }
    useStore.setState({ branch: { label, time: m.time, population: m.population, species: m.species, history: m.history, settings: m.settings } });
  };
  worker.postMessage({ type: 'load', state });
  timer = setInterval(() => {
    const t = useStore.getState().hud?.time;
    if (worker && typeof t === 'number') worker.postMessage({ type: 'target', time: t });
  }, 250);
}

export function stopBranch() {
  worker?.terminate();
  worker = null;
  if (timer) clearInterval(timer);
  timer = null;
  if (useStore.getState().branch) useStore.setState({ branch: null });
}

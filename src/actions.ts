import { client } from './client';
import { SimSettings, getPreset } from './sim/config';
import { useStore } from './store';
import { putSave, loadSave } from './persistence/db';
import { stopBranch } from './branch';

const st = () => useStore.getState();

export function newExperiment(settings: SimSettings) {
  stopBranch();
  const c = client();
  c.send({ type: 'init', settings });
  useStore.setState({ selectedId: 0, detail: null, detailGenome: null, detailParent: null, follow: false, panel: null, paused: false });
  c.send({ type: 'pause', paused: false });
  localStorage.setItem('evolution.lastPreset', settings.preset);
}

export function startPreset(id: Parameters<typeof getPreset>[0]) {
  newExperiment(getPreset(id).build());
}

export async function loadExperimentFromSave(id: string) {
  const state = await loadSave(id);
  stopBranch();
  loadExperimentState(state);
}

export function loadExperimentState(state: unknown) {
  stopBranch(); // a fork restarts its branch right after loading
  const c = client();
  c.send({ type: 'load', state });
  useStore.setState({ selectedId: 0, detail: null, detailGenome: null, follow: false, panel: null, paused: false });
  c.send({ type: 'pause', paused: false });
}

export async function saveExperiment(name?: string, auto = false) {
  const c = client();
  const state = await c.request<Record<string, unknown>>({ type: 'request', what: 'save' });
  if (!state || (state as { error?: string }).error) throw new Error('Could not serialise experiment.');
  const s = state.settings as SimSettings;
  return putSave(state, name ?? s.name, auto);
}

export function setPaused(p: boolean) {
  client().send({ type: 'pause', paused: p });
  useStore.setState({ paused: p });
}

export function togglePause() { setPaused(!st().paused); }

export function setSpeed(s: number) {
  client().send({ type: 'speed', speed: s });
  useStore.setState({ speed: s });
  if (st().paused) setPaused(false);
}

export function select(id: number) {
  const cur = st().selectedId;
  if (id === cur) return;
  client().send({ type: 'select', id });
  useStore.setState({ selectedId: id, detail: null, detailGenome: null, detailParent: null, similarity: null, highlightJoint: -1, highlightSensor: null });
  if (!id) useStore.setState({ follow: false });
}

export function bookmark(id: number, on: boolean) {
  client().send({ type: 'bookmark', id, on });
}

export function setSetting(key: string, value: unknown) {
  client().send({ type: 'setting', key, value });
  const s = st().settings;
  if (s) {
    const copy = JSON.parse(JSON.stringify(s));
    const path = key.split('.');
    let o = copy;
    for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
    o[path[path.length - 1]] = value;
    useStore.setState({ settings: copy });
  }
}

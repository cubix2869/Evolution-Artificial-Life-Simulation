import { create } from 'zustand';
import type { SimSettings } from './sim/config';
import type { DetailMsg, Hud } from './sim/protocol';
import type { EventType } from './sim/world';

export type Overlay = 'natural' | 'energy' | 'genetic' | 'physical' | 'ecological' | 'neural' | 'lineage' | 'trail';
export type EcoField = 'plant' | 'temperature' | 'toxicity' | 'moisture' | 'resistance' | 'scent' | 'carrion';
export type Tool = 'inspect' | 'resource' | 'terrain' | 'temperature' | 'organism' | 'select' | 'measure' | 'event';
export type Panel = null | 'analytics' | 'history' | 'laboratory' | 'experiment' | 'specimens' | 'help';
export type InspectorTab = 'overview' | 'anatomy' | 'brain' | 'genome';

export interface ToolOptions {
  radius: number;
  amount: number;
  falloff: number;
  resourceMode: 'add' | 'remove';
  terrainMode: 'rock' | 'erase' | 'dense';
  tempMode: 'heat' | 'cold';
  spawnKind: 'random' | 'clone' | 'specimen';
  spawnArch: string;
  spawnCount: number;
  event: EventType;
}

export interface Toast { id: number; text: string; kind: 'info' | 'warn' | 'error' }

export interface BranchState {
  label: string; time: number; population: number; species: number;
  history: { t: number[]; data: Record<string, number[]>; species: Record<number, number>[]; interval: number };
  settings: SimSettings;
}

interface State {
  phase: 'intro' | 'app';
  hud: Hud | null;
  settings: SimSettings | null;
  paused: boolean;
  speed: number;
  selectedId: number;
  detail: DetailMsg | null;
  /** Genome info persists across detail updates. */
  detailGenome: DetailMsg['genome'] | null;
  detailParent: DetailMsg['parentGenome'] | null;
  similarity: number | null;
  inspectorTab: InspectorTab;
  follow: boolean;
  overlay: Overlay;
  ecoField: EcoField;
  trails: boolean;
  tool: Tool;
  toolOpts: ToolOptions;
  panel: Panel;
  uiHidden: boolean;
  observation: boolean;
  observationReason: string;
  diagnostics: boolean;
  neuralPaused: boolean;
  highlightJoint: number;
  highlightSensor: string | null;
  lineageRoot: number;
  toasts: Toast[];
  /** Live counterfactual branch A (runs headless alongside the main experiment). */
  branch: BranchState | null;
  clipboardGenome: DetailMsg['genome'] | null;
  firstRun: boolean;
  onboardingStep: number;
  set: (p: Partial<State>) => void;
  setToolOpts: (p: Partial<ToolOptions>) => void;
  toast: (text: string, kind?: Toast['kind']) => void;
}

let toastId = 1;

export const useStore = create<State>((set, get) => ({
  phase: 'intro',
  hud: null,
  settings: null,
  paused: false,
  speed: 1,
  selectedId: 0,
  detail: null,
  detailGenome: null,
  detailParent: null,
  similarity: null,
  inspectorTab: 'overview',
  follow: false,
  overlay: 'natural',
  ecoField: 'plant',
  trails: false,
  tool: 'inspect',
  toolOpts: {
    radius: 60, amount: 60, falloff: 1, resourceMode: 'add', terrainMode: 'rock', tempMode: 'heat',
    spawnKind: 'random', spawnArch: 'any', spawnCount: 1, event: 'bloom',
  },
  panel: null,
  uiHidden: false,
  observation: false,
  observationReason: '',
  diagnostics: false,
  neuralPaused: false,
  highlightJoint: -1,
  highlightSensor: null,
  lineageRoot: 0,
  toasts: [],
  branch: null,
  clipboardGenome: null,
  firstRun: !localStorage.getItem('evolution.seenIntro'),
  onboardingStep: 0,
  set: (p) => set(p),
  setToolOpts: (p) => set({ toolOpts: { ...get().toolOpts, ...p } }),
  toast: (text, kind = 'info') => {
    const id = toastId++;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), kind === 'error' ? 7000 : 3500);
  },
}));

export const SPEEDS = [0.25, 0.5, 1, 2, 5, 10, -1];
export function speedLabel(s: number) {
  return s < 0 ? 'MAX' : `${s}×`;
}

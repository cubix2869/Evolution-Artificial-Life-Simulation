import type { SimSettings } from './config';
import type { Genome } from './genome';
import type { EventType } from './world';

/** Per-creature stride in the frame snapshot. */
export const CS = 12;
/** Per-segment stride in the frame snapshot. */
export const SS = 8;

export const CF = {
  id: 0, segStart: 1, segCount: 2, speciesHue: 3, energy: 4, gen: 5,
  hue: 6, sat: 7, light: 8, transl: 9, flags: 10, diet: 11,
} as const;
export const SF = { x: 0, y: 1, a: 2, len: 3, rad: 4, torque: 5, touch: 6, pattern: 7 } as const;

export const FLAG = { manual: 1, bookmarked: 2, attacked: 4, feeding: 8, engineered: 16, reproducing: 32 } as const;

export interface Hud {
  time: number;
  population: number;
  maxGen: number;
  meanGen: number;
  species: number;
  energyAvg: number;
  daylight: number;
  season: string;
  temperature: number;
  mode: 'ecosystem' | 'lab';
  speed: number;
  achievedSpeed: number;
  stepsPerSec: number;
  physMs: number;
  neuralMs: number;
  bodies: number;
  capBlocked: boolean;
  lab?: { generation: number; timeLeft: number; best: number; bestEver: number };
  plant: number;
  /** Total plant carrying capacity (for resource abundance as a fraction). */
  plantCapacity: number;
  /** Cumulative births and deaths since load (interface only). */
  births: number;
  deaths: number;
  /** Latest morphological innovation that has spread (for an unobtrusive notice). */
  innovation?: { n: number; text: string; orgId: number };
  /** Mean motor effort output across organisms, 0..1 (neural drive). */
  activity: number;
  name: string;
  preset: string;
  seed: string;
}

export interface FrameMsg {
  type: 'frame';
  time: number;
  creatures: Float32Array;
  segments: Float32Array;
  count: number;
  hud: Hud;
}

export interface TerrainMsg {
  type: 'terrain';
  W: number; H: number; GW: number; GH: number; cell: number;
  elev: Float32Array; rock: Uint8Array; moist: Float32Array; fert: Float32Array;
  resist: Float32Array; baseTemp: Float32Array;
  version: number;
  waterLevel: number;
  seed: string;
  style: string;
}

export interface FieldsMsg {
  type: 'fields';
  R: Uint8Array; M: Uint8Array; tox: Uint8Array; temp: Int8Array; scent: Uint8Array; K: Uint8Array;
  waterLevel: number;
  daylight: number;
}

export interface NeuronInfo { label: string; desc: string }

export interface DetailMsg {
  type: 'detail';
  id: number;
  alive: boolean;
  code: string;
  speciesId: number;
  speciesName: string;
  speciesHue: number;
  generation: number;
  age: number;
  /** Developmental size, 0.6..1 (1 = adult). */
  growth?: number;
  energy: number;
  Emax: number;
  health: number;
  speed: number;
  distance: number;
  energyUsed: number;
  foodEaten: number;
  meatEaten: number;
  offspring: number;
  stress: number;
  mass: number;
  length: number;
  cause: string | null;
  manual: boolean;
  bookmarked: boolean;
  parentId: number;
  budget: { basal: number; move: number; neural: number; sensor: number; stress: number; intake: number };
  inputs: number[];
  hidden: number[];
  outputs: number[];
  joints: { angle: number; target: number; torque: number; maxT: number; range: number }[];
  segs: { x: number; y: number; a: number; len: number; rad: number; vx: number; vy: number; touch: number }[];
  com: { x: number; y: number };
  temperature: number;
  feed: number;
  effort: number;
  /** Sent only when the genome changes (first detail for an organism). */
  genome?: Genome;
  parentGenome?: Genome | null;
  similarityToParent?: number;
}

export interface TimelineEntry {
  t: number;
  kind: 'event' | 'intervention' | 'species' | 'extinction' | 'milestone' | 'innovation' | 'system';
  label: string;
  detail?: string;
  x?: number;
  y?: number;
}

export interface Milestone { gen: number; time: number; orgId: number; speciesId: number; genome: Genome }

export interface LabGenStat { generation: number; best: number; mean: number; median: number; bestId: number; bestDistance: number; bestEnergy: number }

// ---------------------------------------------------------------- commands
export type Command =
  | { type: 'init'; settings: SimSettings }
  | { type: 'load'; state: unknown }
  | { type: 'speed'; speed: number }
  | { type: 'pause'; paused: boolean }
  | { type: 'select'; id: number }
  | { type: 'pick'; x: number; y: number; radius: number; reqId: number }
  | { type: 'paint'; tool: 'resource' | 'rock' | 'erase' | 'heat' | 'cold' | 'dense' | 'clear'; x: number; y: number; radius: number; amount: number; falloff: number; log: boolean }
  | { type: 'spawn'; kind: 'random' | 'clone' | 'genome'; x: number; y: number; sourceId?: number; genome?: Genome; arch?: string; count?: number; label?: string }
  | { type: 'event'; event: EventType; x: number; y: number; radius?: number }
  | { type: 'bookmark'; id: number; on: boolean }
  | { type: 'setting'; key: string; value: unknown }
  | { type: 'request'; what: 'save' | 'history' | 'species' | 'timeline' | 'lab' | 'diagnostics' | 'milestones' | 'specimens' | 'moments'; reqId: number }
  | { type: 'moment'; id: number; reqId: number }
  | { type: 'lineage'; id: number; reqId: number; depth?: number }
  | { type: 'record'; id: number; reqId: number }
  | { type: 'measure'; x: number; y: number; radius: number; reqId: number }
  | { type: 'region'; x0: number; y0: number; x1: number; y1: number; reqId: number }
  | { type: 'step'; steps: number }
  | { type: 'interestTarget'; reqId: number }
  | { type: 'neuralPaused'; paused: boolean };

export interface ReplyMsg { type: 'reply'; reqId: number; data: unknown }
export interface ErrorMsg { type: 'error'; message: string }
export interface ReadyMsg { type: 'ready'; settings: SimSettings }

export type WorkerMsg = FrameMsg | TerrainMsg | FieldsMsg | DetailMsg | ReplyMsg | ErrorMsg | ReadyMsg;

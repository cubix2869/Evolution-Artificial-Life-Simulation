import { Architecture } from './genome';
import { DEFAULT_MUTATION, MutationSettings } from './mutation';
import { EventType, WorldSettings } from './world';

export type SimMode = 'ecosystem' | 'lab';
export type LabObjective = 'distance' | 'efficiency' | 'target';

export interface LabSettings {
  populationSize: number;
  evalTime: number;
  elitism: number;
  tournament: number;
  objective: LabObjective;
  energyPenalty: number;
  spinPenalty: number;
  crossover: boolean;
}

export interface SimSettings {
  version: 1;
  mode: SimMode;
  name: string;
  preset: PresetId;
  seed: string;
  world: WorldSettings;
  initialPopulation: number;
  architectures: Architecture[];
  populationCap: number;
  /** Minimum population maintained by introducing random immigrants (0 = off). */
  immigration: number;
  mutation: MutationSettings;
  sexual: boolean;
  predation: boolean;
  plasticity: boolean;
  /** Developmental growth: offspring are born small and grow to adult size (off by default). */
  development?: boolean;
  /** Oar feathering of limbs on the return stroke (on unless false). */
  feathering?: boolean;
  /** Rhythmic motor control: brain outputs set stroke amplitudes of a built-in oscillation (off by default). */
  cpg?: boolean;
  /** Diffusing odour: smell reads a wide blur of plant and carrion density instead of the local value (off by default). */
  odour?: boolean;
  /** Identifies one experiment run across saves, forks and reloads (set when the run starts). */
  runId?: string;
  speciesThreshold: number;
  lab: LabSettings;
  scheduledEvents: { time: number; type: EventType }[];
}

export type PresetId = 'genesis' | 'scarcity' | 'divide' | 'frost' | 'archipelago' | 'longwalk' | 'aftermath' | 'blank';

/** Base temperature of the default climate (the founder temperature range is tuned for it). */
export const DEFAULT_TEMP_BASE = 0.1;

const baseWorld: WorldSettings = {
  width: 1800,
  height: 1200,
  style: 'natural',
  abundance: 1.4,
  regen: 0.025,
  patchiness: 1.6,
  tempBase: DEFAULT_TEMP_BASE,
  seasonAmplitude: 0.25,
  dayLength: 150,
  seasonLength: 1200,
  waterLevel: -0.18,
  rockDensity: 1,
  toxicity: 0.4,
  dayNight: true,
  seasons: true,
};

const baseLab: LabSettings = {
  populationSize: 36,
  evalTime: 20,
  elitism: 4,
  tournament: 3,
  objective: 'distance',
  energyPenalty: 0.02,
  spinPenalty: 0.5,
  crossover: false,
};

export function defaultSettings(): SimSettings {
  return {
    version: 1,
    mode: 'ecosystem',
    name: 'Genesis',
    preset: 'genesis',
    seed: 'genesis-001',
    world: { ...baseWorld },
    initialPopulation: 160,
    architectures: ['vermiform', 'radial', 'bilateral', 'asymmetric'],
    populationCap: 320,
    immigration: 10,
    mutation: { ...DEFAULT_MUTATION },
    sexual: false,
    predation: true,
    plasticity: false,
    development: false,
    speciesThreshold: 0.3,
    lab: { ...baseLab },
    scheduledEvents: [],
  };
}

export interface PresetInfo {
  id: PresetId;
  name: string;
  purpose: string;
  build(): SimSettings;
}

function preset(id: PresetId, name: string, purpose: string, patch: (s: SimSettings) => void): PresetInfo {
  return {
    id, name, purpose,
    build: () => {
      const s = defaultSettings();
      s.preset = id;
      s.name = name.charAt(0) + name.slice(1).toLowerCase();
      s.seed = `${id}-${Math.floor(Math.random() * 1e6).toString(36)}`;
      patch(s);
      return s;
    },
  };
}

export const PRESETS: PresetInfo[] = [
  preset('genesis', 'GENESIS', 'Abundant resources and diverse primitive organisms. Observe foundational evolutionary behaviour.', (s) => { s.world.climateDrift = 0.5; }),
  preset('scarcity', 'SCARCITY', 'Limited, unevenly distributed resources. Selection pressure on energy conservation and efficient movement.', (s) => {
    // Scarce, patchy plants with mild seasons. At abundance 0.8 and the default
    // seasons, populations adapted to summer warmth and the first winter
    // (~800-1,050 s) stopped births: 4 of 6 seeds fell to the immigration floor.
    s.world.abundance = 1.1;
    s.world.patchiness = 1.9;
    s.world.regen = 0.035;
    s.world.seasonAmplitude = 0.15;
    s.initialPopulation = 120;
    s.populationCap = 240;
  }),
  preset('divide', 'THE DIVIDE', 'Two climatically distinct regions joined by narrow passages. Observe divergence and specialisation.', (s) => {
    s.world.style = 'divide';
    s.world.rockDensity = 0.5;
    s.world.seasonAmplitude = 0.15;
  }),
  preset('frost', 'FROST', 'A cold world with slow regeneration. Metabolic trade-offs and temperature tolerance.', (s) => {
    s.world.tempBase = -0.6;
    // cold already slows plant growth; at the default 0.025 two of thirteen
    // seeds fell to about 10 organisms in the first winter (one needed immigrants)
    s.world.regen = 0.035;
    s.world.waterLevel = -0.4;
    // winters cut plant capacity about fourfold; at 0.3 the first winter
    // starved some runs down to the immigration floor (measured over 1,300 s)
    s.world.seasonAmplitude = 0.2;
    s.initialPopulation = 130;
  }),
  preset('archipelago', 'ARCHIPELAGO', 'Resource-rich zones separated by difficult terrain. Movement efficiency and ecological isolation.', (s) => {
    s.world.style = 'archipelago';
    s.world.rockDensity = 0.6;
    s.world.toxicity = 0.2;
    s.world.regen = 0.06; // islands are small: faster regrowth damps boom-and-bust overshoot
    s.initialPopulation = 110;
  }),
  preset('longwalk', 'THE LONG WALK', 'Controlled locomotion experiment with an explicit fitness function. Evolve efficient travel.', (s) => {
    s.mode = 'lab';
    s.world = { ...s.world, style: 'arena', width: 2400, height: 1600, rockDensity: 0, toxicity: 0, dayNight: false, seasons: false, abundance: 0.6, waterLevel: -2 };
    s.initialPopulation = 36;
    s.immigration = 0;
    s.predation = false;
  }),
  preset('aftermath', 'AFTERMATH', 'An ecosystem hit by a severe drought after 6 minutes, followed by a cold snap. Observe resilience and recovery.', (s) => {
    s.scheduledEvents = [{ time: 360, type: 'drought' }, { time: 640, type: 'coldsnap' }];
  }),
  preset('blank', 'BLANK WORLD', 'A flat, empty world. Design conditions from scratch with the laboratory tools.', (s) => {
    s.world.style = 'flat';
    s.world.rockDensity = 0;
    s.world.toxicity = 0;
    s.world.abundance = 0.7;
    s.initialPopulation = 0;
    s.immigration = 0;
  }),
];

export function getPreset(id: PresetId): PresetInfo {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

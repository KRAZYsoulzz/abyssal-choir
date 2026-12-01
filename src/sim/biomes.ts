import { ThermalVent } from './fluidField';

export type ScaleName = 'lydian' | 'dorian' | 'pentatonic' | 'wholetone';

export type BiomeId = 'tidepool' | 'abyss' | 'thermal' | 'reef';

export interface BiomePreset {
  id: BiomeId;
  name: string;
  subtitle: string;
  description: string;
  defaultScale: ScaleName;
  baseNutrient: number;
  nutrientRegen: number;
  vorticityStrength: number;
  velocityDamping: number;
  ambientSwirl: number;
  mutationRate: number;
  mutationStrength: number;
  /** Initial population mix */
  initialCounts: {
    grazer: number;
    swimmer: number;
    predator: number;
    signaler: number;
  };
  /** Visual palette tuning for GPU composite shader */
  bgDeep: [number, number, number];
  bgMid: [number, number, number];
  causticTint: [number, number, number];
  /** Permanent thermal/nutrient vents in normalized world coords (0..1) */
  vents: Array<{
    nx: number;
    ny: number;
    radius: number;
    strength: number;
    nutrientRate: number;
    hue: number;
  }>;
}

export const BIOME_PRESETS: readonly BiomePreset[] = [
  {
    id: 'tidepool',
    name: 'Tidepool Genesis',
    subtitle: 'Luminous grazers & gentle gyres',
    description:
      'A sunlit bathypelagic basin rich in plankton blooms where early grazers, agile swimmers, and nascent hunters establish a balanced choir.',
    defaultScale: 'lydian',
    baseNutrient: 0.54,
    nutrientRegen: 0.042,
    vorticityStrength: 18,
    velocityDamping: 0.991,
    ambientSwirl: 22,
    mutationRate: 0.14,
    mutationStrength: 0.25,
    initialCounts: { grazer: 54, swimmer: 26, predator: 10, signaler: 22 },
    bgDeep: [0.012, 0.032, 0.056],
    bgMid: [0.02, 0.068, 0.105],
    causticTint: [0.16, 0.72, 0.85],
    vents: [
      { nx: 0.28, ny: 0.86, radius: 135, strength: 0.55, nutrientRate: 0.24, hue: 178 },
      { nx: 0.74, ny: 0.84, radius: 125, strength: 0.48, nutrientRate: 0.22, hue: 192 },
    ],
  },
  {
    id: 'abyss',
    name: 'Predator Abyss',
    subtitle: 'Lantern hunters & evasive schools',
    description:
      'A stark hadal trench with sharp current shears where amber apex hunters stalk fast-schooling bioluminescent shoals.',
    defaultScale: 'dorian',
    baseNutrient: 0.44,
    nutrientRegen: 0.038,
    vorticityStrength: 26,
    velocityDamping: 0.992,
    ambientSwirl: 32,
    mutationRate: 0.15,
    mutationStrength: 0.28,
    initialCounts: { grazer: 56, swimmer: 28, predator: 19, signaler: 14 },
    bgDeep: [0.008, 0.018, 0.036],
    bgMid: [0.018, 0.038, 0.068],
    causticTint: [0.22, 0.52, 0.78],
    vents: [
      { nx: 0.5, ny: 0.9, radius: 155, strength: 0.65, nutrientRate: 0.28, hue: 34 },
      { nx: 0.16, ny: 0.5, radius: 110, strength: -0.35, nutrientRate: 0.12, hue: 205 },
    ],
  },
  {
    id: 'thermal',
    name: 'Thermal Vent Bloom',
    subtitle: 'Hydrothermal plumes & rapid evolution',
    description:
      'Volcanic chimney plumes pump superheated nutrients upward, accelerating metabolism, swirling convection eddies, and rapid speciation.',
    defaultScale: 'pentatonic',
    baseNutrient: 0.48,
    nutrientRegen: 0.045,
    vorticityStrength: 30,
    velocityDamping: 0.989,
    ambientSwirl: 18,
    mutationRate: 0.22,
    mutationStrength: 0.35,
    initialCounts: { grazer: 48, swimmer: 32, predator: 14, signaler: 20 },
    bgDeep: [0.022, 0.022, 0.038],
    bgMid: [0.055, 0.044, 0.068],
    causticTint: [0.92, 0.56, 0.26],
    vents: [
      { nx: 0.24, ny: 0.92, radius: 140, strength: 0.95, nutrientRate: 0.36, hue: 26 },
      { nx: 0.52, ny: 0.94, radius: 165, strength: 1.1, nutrientRate: 0.42, hue: 38 },
      { nx: 0.8, ny: 0.9, radius: 135, strength: 0.88, nutrientRate: 0.32, hue: 168 },
    ],
  },
  {
    id: 'reef',
    name: 'Harmonic Reef',
    subtitle: 'Four-clade luminous polyphony',
    description:
      'Slow, crystalline currents nurture four distinct musical clades whose chemical trails and bioluminescent pulses weave dense polyphonic choruses.',
    defaultScale: 'wholetone',
    baseNutrient: 0.58,
    nutrientRegen: 0.046,
    vorticityStrength: 15,
    velocityDamping: 0.993,
    ambientSwirl: 16,
    mutationRate: 0.13,
    mutationStrength: 0.22,
    initialCounts: { grazer: 34, swimmer: 30, predator: 12, signaler: 38 },
    bgDeep: [0.01, 0.034, 0.048],
    bgMid: [0.018, 0.075, 0.095],
    causticTint: [0.24, 0.86, 0.78],
    vents: [
      { nx: 0.32, ny: 0.72, radius: 140, strength: 0.4, nutrientRate: 0.22, hue: 164 },
      { nx: 0.68, ny: 0.72, radius: 140, strength: 0.4, nutrientRate: 0.22, hue: 196 },
    ],
  },
];

export function getBiomePreset(id: BiomeId): BiomePreset {
  return BIOME_PRESETS.find((b) => b.id === id) ?? BIOME_PRESETS[0]!;
}

export function instantiateBiomeVents(
  biome: BiomePreset,
  worldWidth: number,
  worldHeight: number
): ThermalVent[] {
  return biome.vents.map((v) => ({
    x: v.nx * worldWidth,
    y: v.ny * worldHeight,
    radius: v.radius,
    strength: v.strength,
    nutrientRate: v.nutrientRate,
    hue: v.hue,
  }));
}

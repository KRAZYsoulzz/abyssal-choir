import { clamp, hueDistance, lerp, Rng } from './math';
import { NN_HIDDEN_COUNT, NN_INPUT_COUNT, NN_WEIGHT_COUNT } from './neuralNet';

export type BodyPattern = 0 | 1 | 2 | 3; // 0: pulsing nodes, 1: ribs/stripes, 2: dorsal spine, 3: trailing filaments
export type MusicalVoice = 0 | 1 | 2 | 3 | 4; // 0: FM chime, 1: Karplus pluck, 2: abyssal cello/sub, 3: harmonic bell, 4: leviathan whale song
export type DietArchetype = 'grazer' | 'omnivore' | 'predator';

export interface Genome {
  /** Body radius scale: 0.65 (tiny) .. 3.2 (leviathan) */
  bodySize: number;
  /** Articulated body segments: 3 .. 15 */
  segments: number;
  /** Tail / propulsion fin length: 0.35 .. 1.9 */
  finLength: number;
  /** Lateral fins / cilia span: 0.3 .. 1.9 */
  finSpan: number;
  /** 0 = pure plankton grazer, 0.5 = omnivore, 1 = apex predator */
  diet: number;
  /** Sensory range in world units: 75 .. 260 */
  sensorRange: number;
  /** Sensory half-angle FOV in radians: 0.65 .. 2.4 */
  sensorFov: number;
  /** Base bioluminescent hue in degrees [0, 360) */
  hue: number;
  /** Accent hue offset in degrees [-75, 75] */
  accentHueOffset: number;
  /** Bioluminescent organ pattern */
  pattern: BodyPattern;
  /** Metabolic pace: 0.55 (leviathan/glider) .. 1.45 (fast burst) */
  metabolism: number;
  /** Internal pacemaker frequency in Hz: 0.3 .. 3.0 */
  pulseFreq: number;
  /** Musical voice timbre (0..4) */
  musicalVoice: MusicalVoice;
  /** Flat neural network synaptic weights (length NN_WEIGHT_COUNT = 185) */
  weights: Float32Array;
}

export interface SpecimenCard {
  format: 'abyssal-choir-specimen-v1';
  speciesName: string;
  generation: number;
  exportedAt: string;
  genome: Omit<Genome, 'weights'> & { weights: number[] };
}

export const VOICE_NAMES: Record<MusicalVoice, string> = {
  0: 'Crystalline FM',
  1: 'Plucked Harp',
  2: 'Abyssal Cello',
  3: 'Harmonic Bell',
  4: 'Leviathan Song',
};

export function getDietArchetype(diet: number): DietArchetype {
  if (diet < 0.36) return 'grazer';
  if (diet < 0.66) return 'omnivore';
  return 'predator';
}

export function cloneGenome(g: Genome): Genome {
  return {
    ...g,
    weights: new Float32Array(g.weights),
  };
}

/**
 * Create a biologically viable initial neural network seeded with soft instincts
 * so generation-0 organisms immediately swim, seek nutrients/prey, avoid predators,
 * school lightly with kin, and sing—while leaving plenty of headroom for real evolution.
 */
function createSeededWeights(rng: Rng, diet: number): Float32Array {
  const w = new Float32Array(NN_WEIGHT_COUNT);
  for (let i = 0; i < w.length; i++) {
    w[i] = rng.gaussian() * 0.28;
  }

  const b1Offset = NN_INPUT_COUNT * NN_HIDDEN_COUNT;
  const w2Offset = b1Offset + NN_HIDDEN_COUNT;
  const b2Offset = w2Offset + NN_HIDDEN_COUNT * 5;

  const setW1 = (inp: number, hid: number, val: number) => {
    w[hid * NN_INPUT_COUNT + inp] = val + rng.gaussian() * 0.14;
  };
  const setW2 = (hid: number, out: number, val: number) => {
    w[w2Offset + out * NN_HIDDEN_COUNT + hid] = val + rng.gaussian() * 0.14;
  };

  const isPred = diet > 0.58;
  const isGrazer = diet < 0.42;

  // Hidden 0: Food/Nutrient steering channel
  setW1(1, 0, isGrazer ? 1.55 : isPred ? 0.25 : 1.05); // foodAngle
  setW1(0, 0, 0.35);
  setW2(0, 1, 1.35); // -> steer

  // Hidden 1: Prey hunting channel
  setW1(3, 1, isPred ? 1.85 : isGrazer ? -0.1 : 0.95); // preyAngle
  setW1(2, 1, isPred ? 0.65 : 0.25); // preyProx
  setW2(1, 1, isPred ? 1.55 : 0.75); // -> steer toward prey
  setW2(1, 0, isPred ? 0.95 : 0.3); // -> thrust surge when hunting

  // Hidden 2: Predator evasion channel
  setW1(5, 2, isPred ? -0.2 : -1.7); // predAngle -> turn AWAY
  setW1(4, 2, isPred ? 0.1 : 1.45); // predProx -> flee burst
  setW2(2, 1, 1.3); // -> steer away
  setW2(2, 0, 0.9); // -> flee thrust

  // Hidden 3: Kin schooling & gentle flocking
  setW1(7, 3, isGrazer ? 0.85 : 0.25); // kinAngle
  setW1(8, 3, 0.6); // pheromone
  setW2(3, 1, 0.65);

  // Hidden 4: Rhythmic propulsion pacemaker
  setW1(11, 4, 0.85); // pacemaker
  setW1(10, 4, 0.4); // energy
  setW2(4, 0, 0.85); // -> rhythmic thrust
  setW2(4, 2, 0.95); // -> bioluminescent singing pulse

  // Hidden 5: Chemical & bioluminescent communication
  setW1(0, 5, 0.9); // foodProx -> flash when feeding
  setW1(2, 5, isPred ? 1.0 : 0.2); // preyProx -> hunting flash
  setW1(10, 5, 0.75); // high energy -> brighter glow
  setW2(5, 2, 1.05); // -> glowPulse
  setW2(5, 3, 0.85); // -> chemEmit

  // Hidden 6: Reproduction readiness
  setW1(10, 6, 1.6); // energy -> reproduce
  setW2(6, 4, 1.35);

  // Base output biases: gentle forward cruise, subtle baseline glow
  w[b2Offset + 0] = 0.35 + rng.range(-0.1, 0.15); // thrust
  w[b2Offset + 1] = rng.range(-0.08, 0.08); // steer
  w[b2Offset + 2] = -0.1 + rng.range(-0.1, 0.15); // glow
  w[b2Offset + 3] = -0.15; // chem
  w[b2Offset + 4] = 0.2; // reproduce

  return w;
}

export function createArchetypeGenome(
  rng: Rng,
  archetype: 'grazer' | 'swimmer' | 'predator' | 'signaler'
): Genome {
  if (archetype === 'grazer') {
    const diet = rng.range(0.05, 0.24);
    return {
      bodySize: rng.range(0.78, 1.12),
      segments: rng.int(4, 6),
      finLength: rng.range(0.75, 1.25),
      finSpan: rng.range(0.85, 1.45),
      diet,
      sensorRange: rng.range(115, 165),
      sensorFov: rng.range(1.6, 2.3),
      hue: rng.range(168, 202), // luminous cyan / aquamarine
      accentHueOffset: rng.range(-25, 30),
      pattern: rng.pick([0, 3] as const),
      metabolism: rng.range(0.72, 0.96),
      pulseFreq: rng.range(0.65, 1.35),
      musicalVoice: 0,
      weights: createSeededWeights(rng, diet),
    };
  }

  if (archetype === 'swimmer') {
    const diet = rng.range(0.28, 0.56);
    return {
      bodySize: rng.range(0.95, 1.32),
      segments: rng.int(6, 9),
      finLength: rng.range(1.15, 1.65),
      finSpan: rng.range(0.55, 1.05),
      diet,
      sensorRange: rng.range(140, 195),
      sensorFov: rng.range(1.15, 1.85),
      hue: rng.range(128, 166), // emerald / seafoam bioluminescence
      accentHueOffset: rng.range(15, 55),
      pattern: rng.pick([1, 2] as const),
      metabolism: rng.range(0.92, 1.18),
      pulseFreq: rng.range(1.1, 2.0),
      musicalVoice: 1,
      weights: createSeededWeights(rng, diet),
    };
  }

  if (archetype === 'predator') {
    const diet = rng.range(0.74, 0.96);
    return {
      bodySize: rng.range(1.32, 1.82),
      segments: rng.int(6, 9),
      finLength: rng.range(1.15, 1.65),
      finSpan: rng.range(0.6, 1.15),
      diet,
      sensorRange: rng.range(165, 220),
      sensorFov: rng.range(0.8, 1.35),
      hue: rng.range(12, 42), // coral-amber / lanternfish gold
      accentHueOffset: rng.range(-25, 22),
      pattern: rng.pick([1, 2] as const),
      metabolism: rng.range(1.05, 1.35),
      pulseFreq: rng.range(0.55, 1.15),
      musicalVoice: 2,
      weights: createSeededWeights(rng, diet),
    };
  }

  // 'signaler': luminous jellyfish-like harmonic lantern
  const diet = rng.range(0.18, 0.45);
  return {
    bodySize: rng.range(1.0, 1.45),
    segments: rng.int(4, 7),
    finLength: rng.range(0.95, 1.55),
    finSpan: rng.range(1.1, 1.55),
    diet,
    sensorRange: rng.range(130, 185),
    sensorFov: rng.range(1.7, 2.35),
    hue: rng.range(196, 226), // glacial sapphire-cyan
    accentHueOffset: rng.range(-40, 20),
    pattern: rng.pick([0, 3] as const),
    metabolism: rng.range(0.78, 1.02),
    pulseFreq: rng.range(1.2, 2.4),
    musicalVoice: 3,
    weights: createSeededWeights(rng, diet),
  };
}

/**
 * Create a rare, colossal 14-segment Abyssal Leviathan genome — a serene
 * filter-feeding / pelagic giant with trailing lantern ribbons and deep whale song.
 */
export function createLeviathanGenome(rng: Rng): Genome {
  const diet = rng.range(0.32, 0.58);
  return {
    bodySize: rng.range(2.45, 2.95),
    segments: rng.int(12, 15),
    finLength: rng.range(1.5, 1.85),
    finSpan: rng.range(1.55, 1.88),
    diet,
    sensorRange: rng.range(215, 255),
    sensorFov: rng.range(1.5, 2.1),
    hue: rng.pick([184, 198, 42, 162, 214]),
    accentHueOffset: rng.range(-38, 38),
    pattern: rng.pick([0, 2, 3] as const),
    metabolism: rng.range(0.58, 0.74),
    pulseFreq: rng.range(0.32, 0.56),
    musicalVoice: 4,
    weights: createSeededWeights(rng, diet),
  };
}

/**
 * Blend + uniform genetic crossover between two parent genomes.
 * `balance` in [0, 1]: 0 favors parent A, 1 favors parent B, 0.5 is even mix.
 */
export function crossoverGenomes(a: Genome, b: Genome, rng: Rng, balance = 0.5): Genome {
  const mix = clamp(balance, 0, 1);
  const pickScalar = (va: number, vb: number) => {
    const t = clamp(mix + rng.range(-0.22, 0.22), 0, 1);
    return lerp(va, vb, t);
  };

  // Shortest-arc hue interpolation
  const hueDiff = ((((b.hue - a.hue) % 360) + 540) % 360) - 180;
  const hue = (((a.hue + hueDiff * mix) % 360) + 360) % 360;

  const weights = new Float32Array(NN_WEIGHT_COUNT);
  for (let i = 0; i < NN_WEIGHT_COUNT; i++) {
    const r = rng.next();
    if (r < 0.35) {
      weights[i] = lerp(a.weights[i]!, b.weights[i]!, mix);
    } else {
      weights[i] = rng.next() < mix ? b.weights[i]! : a.weights[i]!;
    }
  }

  return {
    bodySize: clamp(pickScalar(a.bodySize, b.bodySize), 0.65, 2.1),
    segments: clamp(Math.round(pickScalar(a.segments, b.segments)), 3, 10),
    finLength: clamp(pickScalar(a.finLength, b.finLength), 0.35, 1.8),
    finSpan: clamp(pickScalar(a.finSpan, b.finSpan), 0.3, 1.6),
    diet: clamp(pickScalar(a.diet, b.diet), 0, 1),
    sensorRange: clamp(pickScalar(a.sensorRange, b.sensorRange), 75, 230),
    sensorFov: clamp(pickScalar(a.sensorFov, b.sensorFov), 0.65, 2.4),
    hue,
    accentHueOffset: clamp(pickScalar(a.accentHueOffset, b.accentHueOffset), -75, 75),
    pattern: rng.next() < mix ? b.pattern : a.pattern,
    metabolism: clamp(pickScalar(a.metabolism, b.metabolism), 0.65, 1.45),
    pulseFreq: clamp(pickScalar(a.pulseFreq, b.pulseFreq), 0.45, 3.0),
    musicalVoice: rng.next() < mix ? b.musicalVoice : a.musicalVoice,
    weights,
  };
}

/**
 * Mutate a genome in place (returns a cloned mutated copy).
 */
export function mutateGenome(
  source: Genome,
  rng: Rng,
  rate = 0.14,
  strength = 0.24
): Genome {
  const g = cloneGenome(source);
  const m = (val: number, scale: number, min: number, max: number) =>
    rng.next() < rate * 1.4 ? clamp(val + rng.gaussian() * scale * strength, min, max) : val;

  g.bodySize = m(g.bodySize, 0.26, 0.65, 2.1);
  if (rng.next() < rate * 0.45) {
    g.segments = clamp(g.segments + (rng.next() < 0.5 ? -1 : 1), 3, 10);
  }
  g.finLength = m(g.finLength, 0.28, 0.35, 1.8);
  g.finSpan = m(g.finSpan, 0.26, 0.3, 1.6);
  g.diet = m(g.diet, 0.18, 0, 1);
  g.sensorRange = m(g.sensorRange, 28, 75, 230);
  g.sensorFov = m(g.sensorFov, 0.26, 0.65, 2.4);
  if (rng.next() < rate * 1.6) {
    g.hue = (((g.hue + rng.gaussian() * 24 * strength) % 360) + 360) % 360;
  }
  g.accentHueOffset = m(g.accentHueOffset, 18, -75, 75);
  if (rng.next() < rate * 0.2) {
    g.pattern = rng.int(0, 3) as BodyPattern;
  }
  g.metabolism = m(g.metabolism, 0.16, 0.65, 1.45);
  g.pulseFreq = m(g.pulseFreq, 0.35, 0.45, 3.0);
  if (rng.next() < rate * 0.18) {
    g.musicalVoice = rng.int(0, 3) as MusicalVoice;
  }

  for (let i = 0; i < g.weights.length; i++) {
    if (rng.next() < rate) {
      g.weights[i] = clamp(g.weights[i]! + rng.gaussian() * strength * 0.65, -3.5, 3.5);
    }
  }

  return g;
}

/**
 * Normalized genetic divergence score between two genomes (0 = identical, > ~1.1 = new species).
 */
export function geneticDistance(a: Genome, b: Genome): number {
  const morphDist =
    Math.abs(a.bodySize - b.bodySize) * 0.75 +
    Math.abs(a.segments - b.segments) * 0.12 +
    Math.abs(a.diet - b.diet) * 1.45 +
    Math.abs(a.finLength - b.finLength) * 0.35 +
    Math.abs(a.finSpan - b.finSpan) * 0.35 +
    (hueDistance(a.hue, b.hue) / 180) * 0.65 +
    (a.musicalVoice !== b.musicalVoice ? 0.35 : 0);

  let weightDiffSum = 0;
  for (let i = 0; i < NN_WEIGHT_COUNT; i++) {
    weightDiffSum += Math.abs(a.weights[i]! - b.weights[i]!);
  }
  const brainDist = (weightDiffSum / NN_WEIGHT_COUNT) * 1.3;

  return morphDist + brainDist;
}

export function serializeSpecimen(
  genome: Genome,
  speciesName: string,
  generation: number
): SpecimenCard {
  return {
    format: 'abyssal-choir-specimen-v1',
    speciesName,
    generation,
    exportedAt: new Date().toISOString(),
    genome: {
      bodySize: genome.bodySize,
      segments: genome.segments,
      finLength: genome.finLength,
      finSpan: genome.finSpan,
      diet: genome.diet,
      sensorRange: genome.sensorRange,
      sensorFov: genome.sensorFov,
      hue: genome.hue,
      accentHueOffset: genome.accentHueOffset,
      pattern: genome.pattern,
      metabolism: genome.metabolism,
      pulseFreq: genome.pulseFreq,
      musicalVoice: genome.musicalVoice,
      weights: Array.from(genome.weights, (v) => Number(v.toFixed(4))),
    },
  };
}

export function parseSpecimenCard(raw: string): {
  genome: Genome;
  speciesName: string;
  generation: number;
} {
  const data = JSON.parse(raw) as Partial<SpecimenCard>;
  if (!data || data.format !== 'abyssal-choir-specimen-v1' || !data.genome) {
    throw new Error('Invalid Abyssal Choir specimen card format.');
  }
  const g = data.genome;
  if (!Array.isArray(g.weights) || g.weights.length !== NN_WEIGHT_COUNT) {
    throw new Error(`Specimen neural weights must have length ${NN_WEIGHT_COUNT}.`);
  }

  const weights = new Float32Array(NN_WEIGHT_COUNT);
  for (let i = 0; i < NN_WEIGHT_COUNT; i++) {
    const val = Number(g.weights[i]);
    weights[i] = Number.isFinite(val) ? clamp(val, -3.5, 3.5) : 0;
  }

  return {
    speciesName: typeof data.speciesName === 'string' && data.speciesName.trim() ? data.speciesName.trim() : 'Imported-I',
    generation: Math.max(1, Math.round(Number(data.generation) || 1)),
    genome: {
      bodySize: clamp(Number(g.bodySize) || 1, 0.65, 3.2),
      segments: clamp(Math.round(Number(g.segments) || 5), 3, 15),
      finLength: clamp(Number(g.finLength) || 1, 0.35, 1.9),
      finSpan: clamp(Number(g.finSpan) || 1, 0.3, 1.9),
      diet: clamp(Number(g.diet) || 0.2, 0, 1),
      sensorRange: clamp(Number(g.sensorRange) || 140, 75, 260),
      sensorFov: clamp(Number(g.sensorFov) || 1.5, 0.65, 2.4),
      hue: (((Number(g.hue) || 185) % 360) + 360) % 360,
      accentHueOffset: clamp(Number(g.accentHueOffset) || 20, -75, 75),
      pattern: clamp(Math.round(Number(g.pattern) || 0), 0, 3) as BodyPattern,
      metabolism: clamp(Number(g.metabolism) || 1, 0.55, 1.45),
      pulseFreq: clamp(Number(g.pulseFreq) || 1.2, 0.3, 3.0),
      musicalVoice: clamp(Math.round(Number(g.musicalVoice) || 0), 0, 4) as MusicalVoice,
      weights,
    },
  };
}

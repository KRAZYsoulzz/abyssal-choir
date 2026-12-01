import {
  cloneGenome,
  createArchetypeGenome,
  crossoverGenomes,
  Genome,
  mutateGenome,
} from './genome';
import { clamp, Rng } from './math';
import { NeuralNet } from './neuralNet';

export type EvolutionGoal = 'speed' | 'hunter' | 'choir' | 'glider';

export interface EvolutionProgress {
  generation: number;
  totalGenerations: number;
  bestFitness: number;
  avgFitness: number;
  history: number[];
  bestGenome: Genome;
  done: boolean;
}

export const EVOLUTION_GOAL_META: Record<
  EvolutionGoal,
  { name: string; subtitle: string; badge: string }
> = {
  speed: {
    name: 'Speed Demon',
    subtitle: 'Ultra-fast hydrodynamic darts with high-drive fins & sharp turning',
    badge: 'HYDRO-DART',
  },
  hunter: {
    name: 'Apex Hunter',
    subtitle: 'Razor-focused binocular ambush predators with predatory neural wiring',
    badge: 'APEX-PRED',
  },
  choir: {
    name: 'Firefly Choir',
    subtitle: 'Radiant high-pulse bioluminescent signalers with harmonic pacemakers',
    badge: 'CHOIR-SYNC',
  },
  glider: {
    name: 'Abyssal Glider',
    subtitle: 'Colossal low-metabolism deep-sea filter gliders with vast sensory cones',
    badge: 'DEEP-GLIDER',
  },
};

/**
 * Evaluates a candidate genome's real neural network + morphological fitness
 * across randomized sensory trials for the selected evolutionary pressure.
 */
export function evaluateGenomeFitness(genome: Genome, goal: EvolutionGoal, rng: Rng): number {
  const net = new NeuralNet();
  const inp = new Float32Array(12);
  let score = 0;

  if (goal === 'speed') {
    // Reward streamlined size, high finLength, high metabolism, and strong neural thrust + steering responsiveness
    score += (genome.finLength / 1.8) * 32;
    score += (genome.metabolism / 1.45) * 24;
    score += (1 - Math.abs(genome.bodySize - 0.92) / 1.2) * 16;

    let motorSum = 0;
    let steerTrack = 0;
    for (let t = 0; t < 8; t++) {
      const angle = (t / 7) * 2 - 1;
      inp.fill(0);
      inp[0] = 0.7;
      inp[1] = angle;
      inp[9] = 0.6;
      inp[10] = 0.4;
      inp[11] = Math.sin(t * 0.8);
      const out = net.forward(genome.weights, inp);
      motorSum += (out[0]! + 1) * 0.5;
      steerTrack += 1 - Math.abs(out[1]! - angle) * 0.5;
    }
    score += (motorSum / 8) * 18 + (steerTrack / 8) * 14;
  } else if (goal === 'hunter') {
    // Reward predatory diet, strong vision, sizeable body, and neural prey pursuit + bite thrust
    score += genome.diet * 34;
    score += ((genome.sensorRange - 75) / 160) * 18;
    score += (1 - Math.abs(genome.bodySize - 1.65) / 1.2) * 14;

    let pursuit = 0;
    for (let t = 0; t < 8; t++) {
      const preyAng = rng.range(-0.9, 0.9);
      inp.fill(-0.5);
      inp[2] = 0.8; // prey close
      inp[3] = preyAng;
      inp[10] = 0.2;
      const out = net.forward(genome.weights, inp);
      const aligned = 1 - Math.abs(out[1]! - preyAng) * 0.6;
      pursuit += clamp(aligned, 0, 1) * 0.65 + ((out[0]! + 1) * 0.5) * 0.35;
    }
    score += (pursuit / 8) * 36;
  } else if (goal === 'choir') {
    // Reward vibrant harmonic signalers: high glow + chem output synced to pacemaker & kin
    score += (genome.pulseFreq / 3.0) * 22;
    score += (genome.finSpan / 1.6) * 16;
    score += genome.musicalVoice === 3 || genome.musicalVoice === 0 ? 10 : 4;

    let syncScore = 0;
    for (let t = 0; t < 8; t++) {
      const phase = Math.sin((t / 8) * Math.PI * 2);
      inp.fill(0);
      inp[6] = 0.7; // kin nearby
      inp[7] = phase * 0.5;
      inp[10] = 0.6;
      inp[11] = phase;
      const out = net.forward(genome.weights, inp);
      const glow = (out[2]! + 1) * 0.5;
      const chem = (out[3]! + 1) * 0.5;
      // Reward glowing brightly in phase with pacemaker
      syncScore += (phase > 0 ? glow : 1 - glow * 0.6) * 0.65 + chem * 0.35;
    }
    score += (syncScore / 8) * 48;
  } else {
    // 'glider': large efficient peaceful filter glider with wide sensory range & steady cruise
    score += ((genome.bodySize - 0.65) / 1.45) * 28;
    score += (1 - genome.diet) * 26;
    score += (1 - (genome.metabolism - 0.65) / 0.8) * 22;
    score += (genome.sensorFov / 2.4) * 12;

    let efficiency = 0;
    for (let t = 0; t < 6; t++) {
      const foodAng = (t / 5) * 2 - 1;
      inp.fill(0);
      inp[0] = 0.85;
      inp[1] = foodAng;
      inp[10] = 0.5;
      const out = net.forward(genome.weights, inp);
      efficiency += (1 - Math.abs(out[1]! - foodAng) * 0.5) * 0.6 + (1 - Math.abs(out[0]! - 0.2)) * 0.4;
    }
    score += (efficiency / 6) * 18;
  }

  return clamp(score, 0, 110);
}

/**
 * Runs a fast-forward genetic algorithm (tournament selection + crossover + mutation)
 * over N generations, invoking `onProgress` periodically for live UI curves.
 */
export function runEvolutionChamber(
  goal: EvolutionGoal,
  totalGenerations = 500,
  populationSize = 36,
  seed = Date.now() & 0xfffffff,
  onProgress?: (p: EvolutionProgress) => void
): EvolutionProgress {
  const rng = new Rng(seed);
  const startArch =
    goal === 'hunter' ? 'predator' : goal === 'choir' ? 'signaler' : goal === 'speed' ? 'swimmer' : 'grazer';

  let pop: Genome[] = Array.from({ length: populationSize }, () => {
    const base = createArchetypeGenome(rng, startArch);
    return mutateGenome(base, rng, 0.2, 0.35);
  });

  const history: number[] = [];
  let bestGenome = cloneGenome(pop[0]!);
  let bestFitness = 0;
  let avgFitness = 0;

  const reportEvery = Math.max(10, Math.floor(totalGenerations / 25));

  for (let gen = 1; gen <= totalGenerations; gen++) {
    const scored = pop.map((g) => ({
      genome: g,
      fitness: evaluateGenomeFitness(g, goal, rng),
    }));
    scored.sort((a, b) => b.fitness - a.fitness);

    bestFitness = scored[0]!.fitness;
    bestGenome = cloneGenome(scored[0]!.genome);
    avgFitness = scored.reduce((s, e) => s + e.fitness, 0) / scored.length;

    if (gen === 1 || gen % reportEvery === 0 || gen === totalGenerations) {
      history.push(Number(bestFitness.toFixed(2)));
      if (onProgress) {
        onProgress({
          generation: gen,
          totalGenerations,
          bestFitness,
          avgFitness,
          history: [...history],
          bestGenome: cloneGenome(bestGenome),
          done: gen === totalGenerations,
        });
      }
    }

    // Elitism (keep top 4) + tournament crossover & adaptive mutation
    const nextPop: Genome[] = scored.slice(0, 4).map((e) => cloneGenome(e.genome));
    const mutRate = 0.22 - (gen / totalGenerations) * 0.1;
    const mutStr = 0.34 - (gen / totalGenerations) * 0.16;

    while (nextPop.length < populationSize) {
      // Tournament of 3
      const pickParent = (): Genome => {
        let winner = scored[rng.int(0, scored.length - 1)]!;
        for (let k = 0; k < 2; k++) {
          const cand = scored[rng.int(0, scored.length - 1)]!;
          if (cand.fitness > winner.fitness) winner = cand;
        }
        return winner.genome;
      };
      const child = crossoverGenomes(pickParent(), pickParent(), rng, rng.range(0.35, 0.65));
      nextPop.push(mutateGenome(child, rng, mutRate, mutStr));
    }
    pop = nextPop;
  }

  // Ensure signature visual aesthetics for each evolved archetype
  if (goal === 'hunter') bestGenome.musicalVoice = 2;
  else if (goal === 'choir') bestGenome.musicalVoice = 3;
  else if (goal === 'speed') bestGenome.musicalVoice = 1;
  else bestGenome.musicalVoice = 0;

  return {
    generation: totalGenerations,
    totalGenerations,
    bestFitness,
    avgFitness,
    history,
    bestGenome,
    done: true,
  };
}

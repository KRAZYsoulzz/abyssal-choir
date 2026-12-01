import { EvolutionGoal, runEvolutionChamber } from '../sim/evolutionEngine';

export interface WorkerRequest {
  goal: EvolutionGoal;
  generations: number;
  seed: number;
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { goal, generations, seed } = e.data;
  runEvolutionChamber(goal, generations, 36, seed, (progress) => {
    self.postMessage({
      ...progress,
      bestGenome: {
        ...progress.bestGenome,
        weights: Array.from(progress.bestGenome.weights),
      },
    });
  });
};

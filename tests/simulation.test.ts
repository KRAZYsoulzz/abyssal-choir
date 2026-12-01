import { describe, expect, it } from 'vitest';
import { BIOME_PRESETS } from '../src/sim/biomes';
import { Ecosystem } from '../src/sim/ecosystem';
import { FluidField } from '../src/sim/fluidField';
import {
  createArchetypeGenome,
  crossoverGenomes,
  geneticDistance,
  mutateGenome,
  parseSpecimenCard,
  serializeSpecimen,
} from '../src/sim/genome';
import { Rng } from '../src/sim/math';
import { NeuralNet, NN_INPUT_COUNT, NN_OUTPUT_COUNT, NN_WEIGHT_COUNT } from '../src/sim/neuralNet';
import { SpatialHash } from '../src/sim/spatialHash';

describe('SpatialHash', () => {
  it('returns all entities within query radius and excludes distant ones', () => {
    const hash = new SpatialHash<{ id: number; x: number; y: number }>(1000, 600, 80);
    const items = [
      { id: 1, x: 100, y: 100 },
      { id: 2, x: 130, y: 120 },
      { id: 3, x: 175, y: 100 },
      { id: 4, x: 450, y: 400 },
    ];
    for (const item of items) hash.insert(item);

    const found = hash.queryRadius(100, 100, 50);
    const ids = found.map((f) => f.id).sort();
    expect(ids).toEqual([1, 2]);
  });
});

describe('FluidField Navier-Stokes Solver', () => {
  it('stays numerically finite under strong impulses and reduces divergence via projection', () => {
    const fluid = new FluidField(1600, 960, 48, 30);
    fluid.reset(0.5);

    // Inject strong colliding vortices
    fluid.addForce(600, 480, 320, -140, 110, [0.4, 0.8, 1.0]);
    fluid.addForce(1000, 480, -320, 160, 110, [1.0, 0.5, 0.2]);
    fluid.addNutrient(800, 480, 0.9, 120);
    fluid.addTemperature(800, 720, 0.9, 100);

    for (let i = 0; i < 120; i++) {
      fluid.step(1 / 60, {
        vorticityStrength: 24,
        velocityDamping: 0.99,
        nutrientRegen: 0.04,
        vents: [{ x: 800, y: 820, radius: 120, strength: 0.8, nutrientRate: 0.3, hue: 30 }],
        ambientSwirl: 20,
        time: i / 60,
      });
    }

    expect(Number.isFinite(fluid.totalKineticEnergy)).toBe(true);
    expect(fluid.totalKineticEnergy).toBeGreaterThan(0);
    expect(fluid.maxDivergenceAfterProject).toBeLessThanOrEqual(
      fluid.maxDivergenceBeforeProject + 1e-4
    );

    for (let i = 0; i < fluid.size; i++) {
      expect(Number.isFinite(fluid.vx[i])).toBe(true);
      expect(Number.isFinite(fluid.vy[i])).toBe(true);
      expect(Number.isFinite(fluid.nutrient[i])).toBe(true);
      expect(fluid.nutrient[i]).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(fluid.temperature[i])).toBe(true);
    }
  });
});

describe('NeuralNet & Genome', () => {
  it('computes bounded finite outputs and handles NaN inputs gracefully', () => {
    const rng = new Rng(42);
    const genome = createArchetypeGenome(rng, 'swimmer');
    expect(genome.weights.length).toBe(NN_WEIGHT_COUNT);

    const net = new NeuralNet();
    const inputs = new Float32Array(NN_INPUT_COUNT);
    inputs.fill(0.5);
    inputs[3] = Number.NaN;
    const out = net.forward(genome.weights, inputs);

    expect(out.length).toBe(NN_OUTPUT_COUNT);
    for (let i = 0; i < out.length; i++) {
      expect(Number.isFinite(out[i])).toBe(true);
      expect(out[i]).toBeGreaterThanOrEqual(-1);
      expect(out[i]).toBeLessThanOrEqual(1);
    }
  });

  it('supports genetic crossover, mutation, distance, and Specimen Card roundtrip', () => {
    const rng = new Rng(999);
    const parentA = createArchetypeGenome(rng, 'grazer');
    const parentB = createArchetypeGenome(rng, 'predator');

    const distAB = geneticDistance(parentA, parentB);
    expect(distAB).toBeGreaterThan(0.8);

    const child = crossoverGenomes(parentA, parentB, rng, 0.5);
    expect(geneticDistance(child, parentA)).toBeLessThan(distAB);
    expect(geneticDistance(child, parentB)).toBeLessThan(distAB);

    const mutated = mutateGenome(child, rng, 0.3, 0.4);
    expect(geneticDistance(child, mutated)).toBeGreaterThan(0.05);

    const card = serializeSpecimen(mutated, 'Aurelia-IX', 7);
    const parsed = parseSpecimenCard(JSON.stringify(card));
    expect(parsed.speciesName).toBe('Aurelia-IX');
    expect(parsed.generation).toBe(7);
    expect(geneticDistance(mutated, parsed.genome)).toBeLessThan(0.01);
  });
});

describe('Ecosystem Ecological Soak Tests', () => {
  it('sustains balanced populations, multi-generation evolution, and finite state across 3000 ticks in Tidepool Genesis', () => {
    const eco = new Ecosystem(1600, 960, 'tidepool', 1337);
    const initialCount = eco.organisms.length;
    expect(initialCount).toBeGreaterThan(80);

    for (let t = 0; t < 3000; t++) {
      eco.step(1 / 30, false);
    }

    // Balanced population: neither extinct nor runaway unbounded explosion
    expect(eco.organisms.length).toBeGreaterThanOrEqual(35);
    expect(eco.organisms.length).toBeLessThanOrEqual(eco.maxPopulation + 10);

    // Real reproduction & generational turnover occurred
    expect(eco.totalBirths).toBeGreaterThan(initialCount + 25);
    expect(eco.maxGeneration).toBeGreaterThanOrEqual(3);
    expect(eco.getActiveSpeciesCount()).toBeGreaterThanOrEqual(2);

    // All coordinates and energies remain strictly finite
    for (const org of eco.organisms) {
      expect(Number.isFinite(org.x)).toBe(true);
      expect(Number.isFinite(org.y)).toBe(true);
      expect(Number.isFinite(org.energy)).toBe(true);
      expect(org.x).toBeGreaterThanOrEqual(0);
      expect(org.x).toBeLessThanOrEqual(eco.worldWidth);
      expect(org.y).toBeGreaterThanOrEqual(0);
      expect(org.y).toBeLessThanOrEqual(eco.worldHeight);
    }
  }, 15000);

  it('initializes and stays balanced across all 4 curated biomes', () => {
    for (const biome of BIOME_PRESETS) {
      const eco = new Ecosystem(1600, 960, biome.id, 4242);
      for (let t = 0; t < 1200; t++) {
        eco.step(1 / 30, false);
      }
      expect(eco.organisms.length, `Biome ${biome.id} population`).toBeGreaterThanOrEqual(30);
      expect(eco.organisms.length, `Biome ${biome.id} cap`).toBeLessThanOrEqual(
        eco.maxPopulation + 10
      );
      expect(eco.maxGeneration, `Biome ${biome.id} gen`).toBeGreaterThanOrEqual(2);
    }
  }, 30000);
});

describe('Abyssal Choir 2.0 Features (Flora, Leviathan, Pilot, Mitosis, Events)', () => {
  it('couples AbyssalFloraField smoothly to live fluid surges with strictly finite geometry', () => {
    const eco = new Ecosystem(1600, 960, 'tidepool', 777);
    expect(eco.flora.plants.length).toBeGreaterThanOrEqual(20);
    eco.triggerOceanEvent('jetstream');
    eco.setTiltGravity(0.75, -0.35);

    for (let t = 0; t < 90; t++) {
      eco.step(1 / 30, false);
    }

    for (const plant of eco.flora.plants) {
      for (const node of plant.nodes) {
        expect(Number.isFinite(node.x)).toBe(true);
        expect(Number.isFinite(node.y)).toBe(true);
        expect(node.y).toBeLessThanOrEqual(eco.worldHeight);
      }
    }
  });

  it('summons 12-15 segment Leviathans with whale song, supports Force Mitosis, Pilot override, and Ocean Events', () => {
    const eco = new Ecosystem(1600, 960, 'reef', 5150);
    const beforeCount = eco.organisms.length;

    const lev = eco.summonLeviathan(800, 480);
    expect(lev.isLeviathan).toBe(true);
    expect(lev.spine.length).toBeGreaterThanOrEqual(12);
    expect(lev.genome.musicalVoice).toBe(4);
    expect(eco.audioEvents.some((e) => e.type === 'whale')).toBe(true);

    const daughter = eco.forceMitosis(eco.organisms[0]!.id);
    expect(daughter).not.toBeNull();
    expect(daughter!.generation).toBe(2);
    expect(eco.organisms.length).toBe(beforeCount + 2);

    // Pilot mode direct steering & singing
    eco.pilot.organismId = lev.id;
    eco.pilot.targetAngle = 0;
    eco.pilot.thrust = 1.0;
    eco.pilot.singRequested = true;
    for (let i = 0; i < 30; i++) {
      eco.step(1 / 30, true);
    }
    expect(eco.pilot.singRequested).toBe(false);

    // Choir Wave & Plankton Rain
    eco.triggerOceanEvent('plankton_rain');
    eco.triggerOceanEvent('choir_wave');
    eco.step(1 / 30, true);
    expect(eco.choirSynchrony).toBeGreaterThanOrEqual(0);
    expect(eco.choirSynchrony).toBeLessThanOrEqual(1);
    expect(eco.history[eco.history.length - 1]!.avgBodySize).toBeGreaterThan(0.5);
  });
});

describe('Abyssal Choir 3.0 Features (Conductor, Brain Surgery, Evolution Chamber, Mic)', () => {
  it('places Harmonic Gates and Vortex Turbines and triggers musical gate events on pass-through', () => {
    const eco = new Ecosystem(1600, 960, 'tidepool', 9090);
    const org = eco.organisms[0]!;
    const gateRes = eco.toggleHarmonicGate(org.x, org.y);
    expect(gateRes.action).toBe('added');
    expect(eco.gates.length).toBe(1);

    const turbRes = eco.toggleVortexTurbine(800, 480);
    expect(turbRes.action).toBe('added');
    expect(eco.turbines.length).toBe(1);
    const revRes = eco.toggleVortexTurbine(800, 480);
    expect(revRes.action).toBe('flipped');

    eco.step(1 / 30, true);
    expect(eco.gates[0]!.triggerCount).toBeGreaterThanOrEqual(1);
    expect(eco.audioEvents.some((e) => e.type === 'gate')).toBe(true);

    // Tapping existing gate removes it cleanly
    const rem = eco.toggleHarmonicGate(org.x, org.y);
    expect(rem.action).toBe('removed');
    expect(eco.gates.length).toBe(0);
  });

  it('performs Hebbian brain reinforcement, live brain mutation, and mic reactivity safely', () => {
    const eco = new Ecosystem(1600, 960, 'abyss', 31337);
    eco.step(1 / 30, false);
    const org = eco.organisms[0]!;
    const weightsBefore = new Float32Array(org.genome.weights);
    org.energy = org.maxEnergy * 0.5;

    expect(eco.reinforceOrganismBrain(org.id)).toBe(true);
    expect(org.energy).toBeGreaterThan(org.maxEnergy * 0.6);

    expect(eco.mutateOrganismBrain(org.id)).toBe(true);
    let diff = 0;
    for (let i = 0; i < weightsBefore.length; i++) {
      diff += Math.abs(org.genome.weights[i]! - weightsBefore[i]!);
    }
    expect(diff).toBeGreaterThan(0.1);

    eco.applyMicReaction(0.9, 0.7, 0.8);
    eco.step(1 / 30, false);
    expect(Number.isFinite(eco.fluid.totalKineticEnergy)).toBe(true);
  });

  it('evolves higher fitness over 120 generations in the Evolution Chamber engine', async () => {
    const { runEvolutionChamber } = await import('../src/sim/evolutionEngine');
    const result = runEvolutionChamber('hunter', 120, 28, 12345);
    expect(result.done).toBe(true);
    expect(result.history.length).toBeGreaterThan(4);
    expect(result.bestFitness).toBeGreaterThanOrEqual(result.history[0]!);
    expect(result.bestGenome.diet).toBeGreaterThan(0.5);
  });

  it('allows piloted organisms (including grazers & Leviathans) to lunge and eat smaller creatures', () => {
    const eco = new Ecosystem(1600, 960, 'tidepool', 4242);
    const pilotOrg = eco.organisms[0]!;
    const prey = eco.organisms.find((o) => o.id !== pilotOrg.id && o.genome.bodySize <= pilotOrg.genome.bodySize * 1.15)!;
    expect(prey).toBeDefined();

    // Place prey directly in front of piloted organism's mouth and trigger Chomp lunge
    pilotOrg.angle = 0;
    pilotOrg.x = 700;
    pilotOrg.y = 480;
    prey.x = 716;
    prey.y = 480;
    prey.energy = 80;

    eco.pilot.organismId = pilotOrg.id;
    eco.pilot.targetAngle = 0;
    eco.pilot.thrust = 1.0;
    eco.pilot.lungeRequested = true;
    const sizeBefore = pilotOrg.genome.bodySize;

    eco.step(1 / 30, true);
    expect(pilotOrg.mealsEaten).toBeGreaterThanOrEqual(1);
    expect(eco.getOrganismById(prey.id)).toBeUndefined();
    expect(pilotOrg.genome.bodySize).toBeGreaterThan(sizeBefore);
    expect(eco.audioEvents.some((e) => e.type === 'hunt' && e.organismId === pilotOrg.id)).toBe(true);
  });
});

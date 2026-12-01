import { BiomeId, BiomePreset, getBiomePreset, instantiateBiomeVents } from './biomes';
import { FluidField, ThermalVent } from './fluidField';
import {
  cloneGenome,
  createArchetypeGenome,
  crossoverGenomes,
  DietArchetype,
  geneticDistance,
  Genome,
  getDietArchetype,
  MusicalVoice,
  mutateGenome,
} from './genome';
import { clamp, hslToRgb, Rng, wrapAngle } from './math';
import { NeuralNet } from './neuralNet';
import { SpatialHash } from './spatialHash';

export interface SpineNode {
  x: number;
  y: number;
}

export interface SensorySnapshot {
  foodX: number | null;
  foodY: number | null;
  preyId: number | null;
  preyX: number | null;
  preyY: number | null;
  predId: number | null;
  predX: number | null;
  predY: number | null;
  kinId: number | null;
  kinX: number | null;
  kinY: number | null;
}

export interface Organism {
  id: number;
  cladeId: number;
  speciesName: string;
  generation: number;
  genome: Genome;
  brain: NeuralNet;

  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angularVel: number;

  energy: number;
  maxEnergy: number;
  age: number;
  maxAge: number;
  offspringCount: number;

  /** Swimming & bioluminescent animation state */
  swimPhase: number;
  pacemakerPhase: number;
  glow: number;
  singCooldown: number;
  biteCooldown: number;
  reproCooldown: number;
  eatFlash: number;

  /** Articulated body spine in world coordinates (0 = head, N-1 = tail tip) */
  spine: SpineNode[];

  /** Latest sensory targets for Microscope visualization */
  sensed: SensorySnapshot;
}

export interface CladeRecord {
  id: number;
  name: string;
  parentId: number | null;
  founderGenome: Genome;
  birthTick: number;
  extinctTick: number | null;
  currentCount: number;
  peakCount: number;
  totalBorn: number;
  hue: number;
  archetype: DietArchetype;
  voice: MusicalVoice;
}

export interface PopulationSample {
  tick: number;
  time: number;
  total: number;
  grazers: number;
  omnivores: number;
  predators: number;
  speciesCount: number;
  avgNutrient: number;
  avgBrainActivity: number;
  cladeCounts: Record<number, number>;
}

export interface FieldNote {
  id: number;
  tick: number;
  time: number;
  category: 'speciation' | 'ecology' | 'hybrid' | 'milestone' | 'event';
  text: string;
  hue: number;
}

export interface AudioTriggerEvent {
  type: 'sing' | 'birth' | 'hunt' | 'feed';
  organismId: number;
  cladeId: number;
  voice: MusicalVoice;
  nx: number; // 0..1 stereo pan position
  ny: number; // 0..1 depth pitch/filter hint
  intensity: number; // 0..1
  pitchFactor: number; // 0..1 derived from size/hue/energy
}

export interface LureBeacon {
  id: number;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  hue: number;
}

export interface ShockwaveRing {
  id: number;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  hue: number;
}

const GENUS_NAMES = [
  'Aurelia',
  'Noctiluca',
  'Vela',
  'Thalassa',
  'Pelagia',
  'Nereis',
  'Cteno',
  'Bathys',
  'Siphon',
  'Chrysaora',
  'Halis',
  'Mnemi',
  'Lumina',
  'Aequorea',
  'Beroe',
  'Pyrosoma',
  'Clione',
  'Vampyra',
  'Stauros',
  'Solmissus',
] as const;

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

function toRoman(n: number): string {
  return ROMAN_NUMERALS[(n - 1) % ROMAN_NUMERALS.length] ?? `${n}`;
}

export class Ecosystem {
  public readonly worldWidth: number;
  public readonly worldHeight: number;
  public readonly fluid: FluidField;
  public readonly spatialHash: SpatialHash<Organism>;
  public readonly rng: Rng;

  public biome: BiomePreset;
  public vents: ThermalVent[] = [];
  public organisms: Organism[] = [];
  public clades = new Map<number, CladeRecord>();
  public history: PopulationSample[] = [];
  public fieldNotes: FieldNote[] = [];
  public lures: LureBeacon[] = [];
  public shockwaves: ShockwaveRing[] = [];
  public audioEvents: AudioTriggerEvent[] = [];

  public tick = 0;
  public simTime = 0;
  public maxGeneration = 1;
  public totalBirths = 0;
  public totalDeaths = 0;

  public readonly maxPopulation = 260;
  public readonly minEcologicalFloor = 24;

  private nextOrgId = 1;
  private nextCladeId = 1;
  private nextNoteId = 1;
  private nextFxId = 1;
  private genusCounts = new Map<string, number>();
  private lastMilestoneGen = 1;
  private queryBuf: Organism[] = [];
  private nnInputBuf = new Float32Array(12);

  constructor(worldWidth = 1600, worldHeight = 960, biomeId: BiomeId = 'tidepool', seed = 20261130) {
    this.worldWidth = worldWidth;
    this.worldHeight = worldHeight;
    this.rng = new Rng(seed);
    this.fluid = new FluidField(worldWidth, worldHeight, 48, 28);
    this.spatialHash = new SpatialHash<Organism>(worldWidth, worldHeight, 95);
    this.biome = getBiomePreset(biomeId);
    this.loadBiome(biomeId, seed);
  }

  loadBiome(biomeId: BiomeId, seed?: number): void {
    if (seed !== undefined) {
      // Deterministic reset when seed provided
      (this as { rng: Rng }).rng = new Rng(seed);
    }
    this.biome = getBiomePreset(biomeId);
    this.vents = instantiateBiomeVents(this.biome, this.worldWidth, this.worldHeight);
    this.fluid.reset(this.biome.baseNutrient);
    this.organisms = [];
    this.clades.clear();
    this.history = [];
    this.fieldNotes = [];
    this.lures = [];
    this.shockwaves = [];
    this.audioEvents = [];
    this.genusCounts.clear();

    this.tick = 0;
    this.simTime = 0;
    this.maxGeneration = 1;
    this.totalBirths = 0;
    this.totalDeaths = 0;
    this.nextOrgId = 1;
    this.nextCladeId = 1;
    this.nextNoteId = 1;
    this.lastMilestoneGen = 1;

    // Seed organic nutrient patches so grazers immediately have interesting gradients
    for (let i = 0; i < 16; i++) {
      const nx = this.rng.range(120, this.worldWidth - 120);
      const ny = this.rng.range(100, this.worldHeight - 100);
      this.fluid.addNutrient(nx, ny, this.rng.range(0.32, 0.58), this.rng.range(95, 190));
    }

    // Spawn 4 founder clades matching the biome preset
    const archetypes: Array<'grazer' | 'swimmer' | 'predator' | 'signaler'> = [
      'grazer',
      'swimmer',
      'predator',
      'signaler',
    ];
    for (const arch of archetypes) {
      const count = this.biome.initialCounts[arch];
      if (count <= 0) continue;
      const founderGenome = createArchetypeGenome(this.rng, arch);
      const clade = this.createClade(founderGenome, null);

      // Place initial shoals in soft clusters across the basin
      const clusterX = this.rng.range(240, this.worldWidth - 240);
      const clusterY = this.rng.range(180, this.worldHeight - 180);
      for (let i = 0; i < count; i++) {
        const g =
          i === 0
            ? cloneGenome(founderGenome)
            : mutateGenome(founderGenome, this.rng, 0.12, 0.18);
        const spread = arch === 'predator' ? 420 : 280;
        const x = clamp(clusterX + this.rng.gaussian() * spread, 80, this.worldWidth - 80);
        const y = clamp(clusterY + this.rng.gaussian() * spread * 0.72, 80, this.worldHeight - 80);
        this.spawnOrganism(g, clade, x, y, 1);
      }
    }

    // Seed initial gentle oceanic swirls in GPU & CPU fluid
    for (let i = 0; i < 6; i++) {
      const sx = this.rng.range(180, this.worldWidth - 180);
      const sy = this.rng.range(140, this.worldHeight - 140);
      const ang = this.rng.range(0, Math.PI * 2);
      const rgb = hslToRgb(this.rng.range(165, 210), 0.78, 0.45);
      this.fluid.addForce(
        sx,
        sy,
        Math.cos(ang) * 95,
        Math.sin(ang) * 95,
        130,
        [rgb[0] * 0.45, rgb[1] * 0.45, rgb[2] * 0.45],
        true
      );
    }

    this.addFieldNote(
      'event',
      `${this.biome.name} initialized — ${this.organisms.length} organisms across ${this.clades.size} founding clades.`,
      188
    );
    this.recordHistorySample();
  }

  private createClade(founderGenome: Genome, parentId: number | null, customName?: string): CladeRecord {
    const id = this.nextCladeId++;
    let name = customName;
    if (!name) {
      const genus = this.rng.pick(GENUS_NAMES);
      const count = (this.genusCounts.get(genus) ?? 0) + 1;
      this.genusCounts.set(genus, count);
      name = `${genus}-${toRoman(count)}`;
    }
    const clade: CladeRecord = {
      id,
      name,
      parentId,
      founderGenome: cloneGenome(founderGenome),
      birthTick: this.tick,
      extinctTick: null,
      currentCount: 0,
      peakCount: 0,
      totalBorn: 0,
      hue: founderGenome.hue,
      archetype: getDietArchetype(founderGenome.diet),
      voice: founderGenome.musicalVoice,
    };
    this.clades.set(id, clade);
    return clade;
  }

  public spawnOrganism(
    genome: Genome,
    clade: CladeRecord,
    x: number,
    y: number,
    generation: number,
    initialEnergyRatio = 0.72
  ): Organism {
    const id = this.nextOrgId++;
    const angle = this.rng.range(-Math.PI, Math.PI);
    const maxEnergy = 115 + genome.bodySize * 68;
    const energy = maxEnergy * clamp(initialEnergyRatio, 0.25, 1.0);
    const segLen = 5.5 + genome.bodySize * 4.2;
    const spine: SpineNode[] = [];
    for (let i = 0; i < genome.segments; i++) {
      spine.push({
        x: x - Math.cos(angle) * segLen * i,
        y: y - Math.sin(angle) * segLen * i,
      });
    }

    const org: Organism = {
      id,
      cladeId: clade.id,
      speciesName: clade.name,
      generation,
      genome,
      brain: new NeuralNet(),
      x,
      y,
      vx: Math.cos(angle) * 18,
      vy: Math.sin(angle) * 18,
      angle,
      angularVel: 0,
      energy,
      maxEnergy,
      age: 0,
      maxAge: 145 + genome.bodySize * 55 + this.rng.range(-20, 30),
      offspringCount: 0,
      swimPhase: this.rng.range(0, Math.PI * 2),
      pacemakerPhase: this.rng.range(0, Math.PI * 2),
      glow: 0.25,
      singCooldown: this.rng.range(0.5, 2.5),
      biteCooldown: 0,
      reproCooldown: 6,
      eatFlash: 0,
      spine,
      sensed: {
        foodX: null,
        foodY: null,
        preyId: null,
        preyX: null,
        preyY: null,
        predId: null,
        predX: null,
        predY: null,
        kinId: null,
        kinX: null,
        kinY: null,
      },
    };

    this.organisms.push(org);
    clade.currentCount++;
    clade.totalBorn++;
    if (clade.currentCount > clade.peakCount) clade.peakCount = clade.currentCount;
    this.totalBirths++;
    if (generation > this.maxGeneration) {
      this.maxGeneration = generation;
      if (generation >= this.lastMilestoneGen + 5) {
        this.lastMilestoneGen = generation;
        this.addFieldNote(
          'milestone',
          `Generation ${generation} reached by ${clade.name} (${clade.archetype} lineage).`,
          clade.hue
        );
      }
    }
    return org;
  }

  /**
   * Release a custom or spliced organism from the Gene Lab or Seed tool.
   */
  public releaseCustomOrganism(
    genome: Genome,
    x: number,
    y: number,
    speciesLabel?: string,
    generation = 1
  ): Organism {
    const clade = this.createClade(genome, null, speciesLabel);
    const org = this.spawnOrganism(cloneGenome(genome), clade, x, y, generation, 0.82);
    const rgb = hslToRgb(genome.hue, 0.9, 0.58);
    this.fluid.addForce(x, y, 0, -25, 70, [rgb[0] * 0.9, rgb[1] * 0.9, rgb[2] * 0.9], true);
    this.addFieldNote(
      'hybrid',
      `Released ${clade.name} (${getDietArchetype(genome.diet)}) into the basin.`,
      genome.hue
    );
    return org;
  }

  /** Interactive tool: drop a glowing lure beacon that attracts nearby organisms. */
  public addLure(x: number, y: number, hue = 178): void {
    this.lures.push({
      id: this.nextFxId++,
      x: clamp(x, 40, this.worldWidth - 40),
      y: clamp(y, 40, this.worldHeight - 40),
      life: 14,
      maxLife: 14,
      hue,
    });
    if (this.lures.length > 6) this.lures.shift();
    const rgb = hslToRgb(hue, 0.95, 0.6);
    this.fluid.addPheromone(x, y, 1.0, 120);
    this.fluid.addForce(x, y, 0, 0, 90, [rgb[0] * 0.85, rgb[1] * 0.85, rgb[2] * 0.85], true);
  }

  /** Interactive tool: trigger a radial pressure shockwave pushing water and organisms. */
  public triggerShockwave(x: number, y: number): void {
    this.shockwaves.push({
      id: this.nextFxId++,
      x,
      y,
      radius: 12,
      maxRadius: 290,
      life: 0.9,
      maxLife: 0.9,
      hue: 194,
    });

    // Radial fluid splats
    const spokes = 10;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      const sx = x + Math.cos(a) * 38;
      const sy = y + Math.sin(a) * 38;
      this.fluid.addForce(
        sx,
        sy,
        Math.cos(a) * 230,
        Math.sin(a) * 230,
        62,
        [0.08, 0.28, 0.42],
        true
      );
    }

    // Push organisms radially outward and trigger bioluminescent startle flashes
    for (let i = 0; i < this.organisms.length; i++) {
      const org = this.organisms[i]!;
      const dx = org.x - x;
      const dy = org.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1 && dist < 320) {
        const push = (1 - dist / 320) * 220;
        org.vx += (dx / dist) * push;
        org.vy += (dy / dist) * push;
        org.glow = Math.min(1, org.glow + 0.65);
      }
    }
  }

  /** Interactive tool: drop a glowing thermal plume (warm) or cold eddy. */
  public applyThermalBrush(x: number, y: number, warm: boolean): void {
    const sign = warm ? 1 : -1;
    this.fluid.addTemperature(x, y, sign * 0.75, 110);
    if (warm) {
      this.fluid.addNutrient(x, y, 0.25, 115);
    }
    const dye: [number, number, number] = warm ? [0.95, 0.45, 0.14] : [0.16, 0.58, 0.95];
    this.fluid.addForce(x, y, 0, -sign * 115, 95, dye, true);
  }

  /** Interactive tool: scatter glowing plankton nutrients. */
  public scatterNutrients(x: number, y: number): void {
    this.fluid.addNutrient(x, y, 0.65, 110);
    this.fluid.addForce(x, y, this.rng.range(-22, 22), this.rng.range(-22, 22), 85, [0.12, 0.78, 0.64], true);
  }

  /** Interactive tool: stir water currents along pointer delta. */
  public stirCurrent(x: number, y: number, dx: number, dy: number): void {
    const fx = clamp(dx * 16, -280, 280);
    const fy = clamp(dy * 16, -280, 280);
    const speed = Math.hypot(fx, fy);
    const tint = clamp(speed / 240, 0.18, 0.95);
    this.fluid.addForce(x, y, fx, fy, 88, [0.14 * tint, 0.62 * tint, 0.85 * tint], true);
  }

  public addFieldNote(category: FieldNote['category'], text: string, hue = 185): void {
    this.fieldNotes.unshift({
      id: this.nextNoteId++,
      tick: this.tick,
      time: this.simTime,
      category,
      text,
      hue,
    });
    if (this.fieldNotes.length > 48) {
      this.fieldNotes.length = 48;
    }
  }

  public getOrganismById(id: number): Organism | undefined {
    for (let i = 0; i < this.organisms.length; i++) {
      if (this.organisms[i]!.id === id) return this.organisms[i];
    }
    return undefined;
  }

  public findOrganismNear(worldX: number, worldY: number, maxRadius = 36): Organism | null {
    let best: Organism | null = null;
    let bestD2 = maxRadius * maxRadius;
    for (let i = 0; i < this.organisms.length; i++) {
      const o = this.organisms[i]!;
      const hitBoost = o.genome.bodySize * 12;
      const dx = o.x - worldX;
      const dy = o.y - worldY;
      const d2 = dx * dx + dy * dy;
      const threshold = (maxRadius + hitBoost) * (maxRadius + hitBoost);
      if (d2 < threshold && d2 < bestD2 + hitBoost * hitBoost) {
        bestD2 = d2;
        best = o;
      }
    }
    return best;
  }

  /**
   * Advance the entire ecosystem (fluid, lures, neural brains, kinematics,
   * grazing, predation, reproduction, speciation, telemetry) by dt seconds.
   */
  public step(dt: number, emitAudio = true): void {
    const safeDt = clamp(dt, 0.004, 0.035);
    this.tick++;
    this.simTime += safeDt;

    // 1. Update active lures and shockwaves
    for (let i = this.lures.length - 1; i >= 0; i--) {
      const lure = this.lures[i]!;
      lure.life -= safeDt;
      if (lure.life <= 0) {
        this.lures.splice(i, 1);
      } else {
        this.fluid.addPheromone(lure.x, lure.y, 0.45 * safeDt, 110);
      }
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i]!;
      sw.life -= safeDt;
      if (sw.life <= 0) {
        this.shockwaves.splice(i, 1);
      } else {
        const progress = 1 - sw.life / sw.maxLife;
        sw.radius = 12 + (sw.maxRadius - 12) * (1 - Math.pow(1 - progress, 2.4));
      }
    }

    // 2. Step Navier-Stokes fluid + nutrient/pheromone/temperature fields
    this.fluid.step(safeDt, {
      vorticityStrength: this.biome.vorticityStrength,
      velocityDamping: this.biome.velocityDamping,
      nutrientRegen: this.biome.nutrientRegen,
      vents: this.vents,
      ambientSwirl: this.biome.ambientSwirl,
      time: this.simTime,
    });

    // 3. Rebuild spatial hash
    this.spatialHash.clear();
    for (let i = 0; i < this.organisms.length; i++) {
      this.spatialHash.insert(this.organisms[i]!);
    }

    // 4. Update each organism (sensing -> neural net -> swimming -> feeding -> reproduction)
    const newborns: Array<{
      genome: Genome;
      parentCladeId: number;
      x: number;
      y: number;
      generation: number;
      energyRatio: number;
    }> = [];
    const deadIds = new Set<number>();

    let brainActivityAccum = 0;

    for (let i = 0; i < this.organisms.length; i++) {
      const org = this.organisms[i]!;
      if (deadIds.has(org.id)) continue;

      const g = org.genome;
      org.age += safeDt;
      org.singCooldown = Math.max(0, org.singCooldown - safeDt);
      org.biteCooldown = Math.max(0, org.biteCooldown - safeDt);
      org.reproCooldown = Math.max(0, org.reproCooldown - safeDt);
      org.eatFlash = Math.max(0, org.eatFlash - safeDt * 2.4);
      org.pacemakerPhase += safeDt * g.pulseFreq * Math.PI * 2;

      // Local environment sampling
      const [fvx, fvy] = this.fluid.sampleVelocity(org.x, org.y);
      const localNutrient = this.fluid.sampleNutrient(org.x, org.y);
      const localTemp = this.fluid.sampleTemperature(org.x, org.y);
      const [nutGradX, nutGradY] = this.fluid.sampleGradient(this.fluid.nutrient, org.x, org.y);
      const [pheroGradX, pheroGradY] = this.fluid.sampleGradient(this.fluid.pheromone, org.x, org.y);

      const cosA = Math.cos(org.angle);
      const sinA = Math.sin(org.angle);

      // Compute food direction (nutrient gradient + active lures)
      let foodDirX = nutGradX * 28;
      let foodDirY = nutGradY * 28;
      let lureAttract = 0;
      for (let l = 0; l < this.lures.length; l++) {
        const lure = this.lures[l]!;
        const dx = lure.x - org.x;
        const dy = lure.y - org.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 4 && dist < g.sensorRange * 2.2) {
          const w = (1 - dist / (g.sensorRange * 2.2)) * 1.4;
          foodDirX += (dx / dist) * w;
          foodDirY += (dy / dist) * w;
          lureAttract = Math.max(lureAttract, w);
        }
      }
      const foodMag = Math.hypot(foodDirX, foodDirY);
      let foodProx = clamp(localNutrient * 0.9 + foodMag * 0.45, 0, 1);
      let foodAngle = 0;
      if (foodMag > 0.02) {
        foodAngle = Math.sin(wrapAngle(Math.atan2(foodDirY, foodDirX) - org.angle));
        org.sensed.foodX = org.x + (foodDirX / foodMag) * Math.min(g.sensorRange * 0.65, 90);
        org.sensed.foodY = org.y + (foodDirY / foodMag) * Math.min(g.sensorRange * 0.65, 90);
      } else {
        org.sensed.foodX = null;
        org.sensed.foodY = null;
      }

      // Query nearby organisms within sensory range
      const neighbors = this.spatialHash.queryRadius(org.x, org.y, g.sensorRange, this.queryBuf);
      let nearestPrey: Organism | null = null;
      let nearestPreyDist = Infinity;
      let nearestPred: Organism | null = null;
      let nearestPredDist = Infinity;
      let nearestKin: Organism | null = null;
      let nearestKinDist = Infinity;
      let mateCandidate: Organism | null = null;

      for (let j = 0; j < neighbors.length; j++) {
        const other = neighbors[j]!;
        if (other.id === org.id || deadIds.has(other.id)) continue;
        const dx = other.x - org.x;
        const dy = other.y - org.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.001 || dist > g.sensorRange) continue;

        const relAngle = wrapAngle(Math.atan2(dy, dx) - org.angle);
        if (Math.abs(relAngle) > g.sensorFov) continue;

        const isSameClade = other.cladeId === org.cladeId;
        const otherIsThreat =
          other.genome.diet > 0.56 &&
          other.genome.bodySize >= g.bodySize * 0.85 &&
          !isSameClade;
        const otherIsPrey =
          g.diet > 0.42 &&
          !isSameClade &&
          other.genome.bodySize <= g.bodySize * 1.15 &&
          other.genome.diet < g.diet + 0.15;

        if (otherIsThreat && dist < nearestPredDist) {
          nearestPredDist = dist;
          nearestPred = other;
        }
        if (otherIsPrey && dist < nearestPreyDist) {
          nearestPreyDist = dist;
          nearestPrey = other;
        }
        if (isSameClade && dist < nearestKinDist) {
          nearestKinDist = dist;
          nearestKin = other;
        }
        if (
          !mateCandidate &&
          dist < 78 &&
          other.reproCooldown <= 0 &&
          other.energy > other.maxEnergy * 0.52 &&
          (isSameClade || geneticDistance(g, other.genome) < 0.95)
        ) {
          mateCandidate = other;
        }
      }

      // Populate Microscope sensory telemetry
      org.sensed.preyId = nearestPrey?.id ?? null;
      org.sensed.preyX = nearestPrey?.x ?? null;
      org.sensed.preyY = nearestPrey?.y ?? null;
      org.sensed.predId = nearestPred?.id ?? null;
      org.sensed.predX = nearestPred?.x ?? null;
      org.sensed.predY = nearestPred?.y ?? null;
      org.sensed.kinId = nearestKin?.id ?? null;
      org.sensed.kinX = nearestKin?.x ?? null;
      org.sensed.kinY = nearestKin?.y ?? null;

      // Build 12 neural network inputs
      const inp = this.nnInputBuf;
      inp[0] = foodProx * 2 - 1;
      inp[1] = foodAngle;
      inp[2] = nearestPrey ? (1 - nearestPreyDist / g.sensorRange) * 2 - 1 : -1;
      inp[3] = nearestPrey
        ? Math.sin(wrapAngle(Math.atan2(nearestPrey.y - org.y, nearestPrey.x - org.x) - org.angle))
        : 0;
      inp[4] = nearestPred ? (1 - nearestPredDist / g.sensorRange) * 2 - 1 : -1;
      inp[5] = nearestPred
        ? Math.sin(wrapAngle(Math.atan2(nearestPred.y - org.y, nearestPred.x - org.x) - org.angle))
        : 0;
      inp[6] = nearestKin ? (1 - nearestKinDist / g.sensorRange) * 2 - 1 : -1;
      inp[7] = nearestKin
        ? Math.sin(wrapAngle(Math.atan2(nearestKin.y - org.y, nearestKin.x - org.x) - org.angle))
        : 0;
      const chemDot = pheroGradX * (-sinA) + pheroGradY * cosA;
      inp[8] = clamp(chemDot * 16 + lureAttract * 0.5, -1, 1);
      const fluidDot = (fvx * cosA + fvy * sinA) / 90;
      inp[9] = clamp(fluidDot, -1, 1);
      inp[10] = clamp((org.energy / org.maxEnergy) * 2 - 1, -1, 1);
      inp[11] = Math.sin(org.pacemakerPhase);

      const out = org.brain.forward(g.weights, inp);
      const thrustOut = (out[0]! + 1) * 0.5; // 0..1
      const steerOut = out[1]!; // -1..1
      const glowOut = (out[2]! + 1) * 0.5; // 0..1
      const chemOut = (out[3]! + 1) * 0.5; // 0..1
      const reproOut = (out[4]! + 1) * 0.5; // 0..1

      brainActivityAccum +=
        (Math.abs(out[0]!) + Math.abs(out[1]!) + Math.abs(out[2]!) + Math.abs(out[3]!)) * 0.25;

      // Temperature accelerates/slows metabolic pace subtly (Q10 biological effect)
      const thermalFactor = clamp(1 + localTemp * 0.35, 0.72, 1.42);

      // Steering & propulsion physics
      const turnRate = (2.7 + g.finSpan * 1.15) / (0.65 + g.bodySize * 0.45);
      org.angularVel = org.angularVel * 0.72 + steerOut * turnRate * 0.28;
      org.angle = wrapAngle(org.angle + org.angularVel * safeDt * 2.2);

      const thrustForce =
        (42 + g.finLength * 56) * g.metabolism * thermalFactor * (0.28 + thrustOut * 0.92);
      const ax = Math.cos(org.angle) * thrustForce;
      const ay = Math.sin(org.angle) * thrustForce;

      // Fluid coupling + quadratic/linear water drag
      const drag = Math.pow(0.955 - g.bodySize * 0.008, safeDt * 60);
      org.vx = (org.vx + (ax + (fvx - org.vx) * 1.65) * safeDt) * drag;
      org.vy = (org.vy + (ay + (fvy - org.vy) * 1.65) * safeDt) * drag;

      const maxSpeed = (98 + g.finLength * 42) * g.metabolism;
      const curSpeed = Math.hypot(org.vx, org.vy);
      if (curSpeed > maxSpeed) {
        org.vx = (org.vx / curSpeed) * maxSpeed;
        org.vy = (org.vy / curSpeed) * maxSpeed;
      }

      org.x += org.vx * safeDt;
      org.y += org.vy * safeDt;

      // Soft cushioned abyssal basin boundary (turns gently inward rather than harsh wall bounce)
      const margin = 44;
      if (org.x < margin) {
        org.vx += (margin - org.x) * 4.2 * safeDt;
        org.x = Math.max(12, org.x);
      } else if (org.x > this.worldWidth - margin) {
        org.vx -= (org.x - (this.worldWidth - margin)) * 4.2 * safeDt;
        org.x = Math.min(this.worldWidth - 12, org.x);
      }
      if (org.y < margin) {
        org.vy += (margin - org.y) * 4.2 * safeDt;
        org.y = Math.max(12, org.y);
      } else if (org.y > this.worldHeight - margin) {
        org.vy -= (org.y - (this.worldHeight - margin)) * 4.2 * safeDt;
        org.y = Math.min(this.worldHeight - 12, org.y);
      }

      // Advance undulating swim phase & update articulated spine IK
      org.swimPhase += safeDt * (3.8 + thrustOut * 6.5 + curSpeed * 0.045);
      this.updateSpine(org);

      // Inject subtle swim vortex & bioluminescent wake into GPU fluid
      if (emitAudio && (this.tick + org.id) % 3 === 0) {
        const tail = org.spine[org.spine.length - 1]!;
        const rgb = hslToRgb(g.hue, 0.92, 0.56);
        const wakeGlow = (0.07 + org.glow * 0.3) * (0.65 + g.bodySize * 0.25);
        this.fluid.pushGpuSplat(
          tail.x,
          tail.y,
          -Math.cos(org.angle) * (16 + thrustOut * 30),
          -Math.sin(org.angle) * (16 + thrustOut * 30),
          22 + g.bodySize * 12,
          [rgb[0] * wakeGlow, rgb[1] * wakeGlow, rgb[2] * wakeGlow]
        );
      }

      // Bioluminescence glow & musical singing trigger
      const targetGlow = clamp(glowOut * 0.85 + org.eatFlash * 0.45, 0.08, 1);
      org.glow += (targetGlow - org.glow) * clamp(safeDt * 6.5, 0, 1);

      if (glowOut > 0.72 && org.singCooldown <= 0) {
        org.singCooldown = clamp(2.1 / g.pulseFreq + this.rng.range(0.4, 2.2), 0.9, 6.5);
        org.glow = Math.min(1, org.glow + 0.35);
        if (emitAudio && this.audioEvents.length < 24) {
          this.audioEvents.push({
            type: 'sing',
            organismId: org.id,
            cladeId: org.cladeId,
            voice: g.musicalVoice,
            nx: clamp(org.x / this.worldWidth, 0, 1),
            ny: clamp(org.y / this.worldHeight, 0, 1),
            intensity: clamp(0.32 + glowOut * 0.55, 0.2, 1),
            pitchFactor: clamp(1 - (g.bodySize - 0.65) / 1.5, 0, 1),
          });
        }
      }

      // Chemical pheromone signaling
      if (chemOut > 0.65 && (this.tick + org.id) % 5 === 0) {
        this.fluid.addPheromone(org.x, org.y, 0.14 * chemOut, 48);
      }

      // Feeding: grazing on diffusing nutrient cloud
      const grazerEff = clamp(1.05 - g.diet * 0.92, 0.08, 1.0);
      if (grazerEff > 0.14 && localNutrient > 0.04) {
        const biteAmt = (0.095 + g.bodySize * 0.04) * grazerEff * safeDt * 3.8;
        const consumed = this.fluid.consumeNutrient(org.x, org.y, biteAmt);
        if (consumed > 0.0005) {
          org.energy = Math.min(org.maxEnergy, org.energy + consumed * 112);
          org.eatFlash = Math.min(1, org.eatFlash + consumed * 4.5);
        }
      }

      // Feeding: predation on nearby smaller/grazer prey
      if (g.diet > 0.44 && org.biteCooldown <= 0 && nearestPrey && !deadIds.has(nearestPrey.id)) {
        const biteRange = 13 + (g.bodySize + nearestPrey.genome.bodySize) * 8.5;
        if (nearestPreyDist <= biteRange) {
          const predEfficiency = clamp((g.diet - 0.35) * 1.45, 0.2, 1.0);
          const damage = (42 + g.bodySize * 28) * predEfficiency;
          nearestPrey.energy -= damage;
          org.biteCooldown = 1.15 / g.metabolism;
          org.eatFlash = 1.0;

          if (nearestPrey.energy <= 0) {
            deadIds.add(nearestPrey.id);
            const energyGain = (34 + nearestPrey.maxEnergy * 0.42) * predEfficiency;
            org.energy = Math.min(org.maxEnergy, org.energy + energyGain);
            // Bioluminescent predation burst in GPU fluid
            const rgb = hslToRgb(g.hue, 0.95, 0.6);
            this.fluid.addForce(
              nearestPrey.x,
              nearestPrey.y,
              org.vx * 0.6,
              org.vy * 0.6,
              64,
              [rgb[0] * 0.95, rgb[1] * 0.95, rgb[2] * 0.95],
              true
            );
            this.fluid.addNutrient(nearestPrey.x, nearestPrey.y, 0.22, 65);
            if (emitAudio && this.audioEvents.length < 24) {
              this.audioEvents.push({
                type: 'hunt',
                organismId: org.id,
                cladeId: org.cladeId,
                voice: 2,
                nx: clamp(org.x / this.worldWidth, 0, 1),
                ny: clamp(org.y / this.worldHeight, 0, 1),
                intensity: 0.72,
                pitchFactor: clamp(1 - (g.bodySize - 0.65) / 1.5, 0, 1),
              });
            }
          } else {
            org.energy = Math.min(org.maxEnergy, org.energy + damage * 0.45);
          }
        }
      }

      // Metabolic energy cost (balanced so healthy organisms survive & reproduce steadily)
      const basalCost =
        (2.15 + g.bodySize * 1.15 + g.sensorRange * 0.0045) * g.metabolism * thermalFactor;
      const moveCost = thrustOut * (1.25 + g.finLength * 0.45);
      const glowCost = glowOut * 0.35;
      org.energy -= (basalCost + moveCost + glowCost) * safeDt;

      // Reproduction (mitosis or sexual crossover)
      const densityPressure = this.organisms.length + newborns.length;
      if (
        densityPressure < this.maxPopulation &&
        org.reproCooldown <= 0 &&
        org.age > 6 &&
        org.energy > org.maxEnergy * 0.78 &&
        reproOut > 0.22
      ) {
        let childGenome: Genome;
        if (mateCandidate) {
          childGenome = crossoverGenomes(g, mateCandidate.genome, this.rng, 0.5);
          childGenome = mutateGenome(
            childGenome,
            this.rng,
            this.biome.mutationRate,
            this.biome.mutationStrength
          );
          mateCandidate.energy -= mateCandidate.maxEnergy * 0.14;
          mateCandidate.reproCooldown = 9;
        } else {
          childGenome = mutateGenome(
            g,
            this.rng,
            this.biome.mutationRate,
            this.biome.mutationStrength
          );
        }

        org.energy *= 0.56;
        org.reproCooldown = 11 / g.metabolism;
        org.offspringCount++;

        const offsetAng = org.angle + Math.PI + this.rng.range(-0.6, 0.6);
        newborns.push({
          genome: childGenome,
          parentCladeId: org.cladeId,
          x: clamp(org.x + Math.cos(offsetAng) * 18, 24, this.worldWidth - 24),
          y: clamp(org.y + Math.sin(offsetAng) * 18, 24, this.worldHeight - 24),
          generation: org.generation + 1,
          energyRatio: 0.62,
        });

        if (emitAudio && this.audioEvents.length < 24) {
          this.audioEvents.push({
            type: 'birth',
            organismId: org.id,
            cladeId: org.cladeId,
            voice: childGenome.musicalVoice,
            nx: clamp(org.x / this.worldWidth, 0, 1),
            ny: clamp(org.y / this.worldHeight, 0, 1),
            intensity: 0.48,
            pitchFactor: clamp(0.45 + (childGenome.hue % 180) / 320, 0, 1),
          });
        }
      }

      // Death from starvation or natural senescence
      if (org.energy <= 0 || org.age >= org.maxAge) {
        deadIds.add(org.id);
      }
    }

    // 5. Process deaths -> return organic detritus to nutrient cloud & update clade counts
    if (deadIds.size > 0) {
      for (let i = this.organisms.length - 1; i >= 0; i--) {
        const org = this.organisms[i]!;
        if (!deadIds.has(org.id)) continue;
        this.organisms.splice(i, 1);
        this.totalDeaths++;
        // Return biomass to diffusing nutrient field
        this.fluid.addNutrient(org.x, org.y, 0.22 + org.genome.bodySize * 0.14, 62);
        const clade = this.clades.get(org.cladeId);
        if (clade) {
          clade.currentCount = Math.max(0, clade.currentCount - 1);
          if (clade.currentCount === 0 && clade.extinctTick === null) {
            clade.extinctTick = this.tick;
          }
        }
      }
    }

    // 6. Birth newborns & check for true evolutionary speciation!
    for (let i = 0; i < newborns.length; i++) {
      const nb = newborns[i]!;
      const parentClade = this.clades.get(nb.parentCladeId);
      let targetClade = parentClade;

      if (!targetClade || geneticDistance(nb.genome, targetClade.founderGenome) > 0.92) {
        // Limit total tracked clades to keep phylogenetic tree legible & memory bounded
        if (this.clades.size < 42) {
          targetClade = this.createClade(nb.genome, parentClade?.id ?? null);
          if (parentClade) {
            this.addFieldNote(
              'speciation',
              `New clade ${targetClade.name} diverged from ${parentClade.name} as a ${targetClade.archetype} at Gen ${nb.generation}.`,
              targetClade.hue
            );
          }
        } else if (!targetClade) {
          targetClade = this.createClade(nb.genome, null);
        }
      }
      targetClade.extinctTick = null;
      this.spawnOrganism(nb.genome, targetClade, nb.x, nb.y, nb.generation, nb.energyRatio);
    }

    // 7. Gentle pelagic drift immigration if user catastrophic actions wipe population very low
    if (this.organisms.length < this.minEcologicalFloor && this.tick % 25 === 0) {
      const arch = this.rng.pick(['grazer', 'swimmer', 'signaler'] as const);
      const g = createArchetypeGenome(this.rng, arch);
      // Reuse closest active clade or create a drifting colonist clade
      let chosenClade: CladeRecord | undefined;
      for (const c of this.clades.values()) {
        if (c.currentCount > 0 && c.archetype === getDietArchetype(g.diet)) {
          chosenClade = c;
          break;
        }
      }
      if (!chosenClade) {
        chosenClade = this.createClade(g, null);
        this.addFieldNote(
          'ecology',
          `Deep current drift carried colonist clade ${chosenClade.name} into the basin.`,
          chosenClade.hue
        );
      }
      const edgeX = this.rng.next() < 0.5 ? 60 : this.worldWidth - 60;
      const edgeY = this.rng.range(120, this.worldHeight - 120);
      this.spawnOrganism(g, chosenClade, edgeX, edgeY, 1, 0.78);
    }

    // 8. Periodically snapshot population & evolutionary telemetry
    if (this.tick % 30 === 0) {
      const avgBrain =
        this.organisms.length > 0 ? brainActivityAccum / this.organisms.length : 0;
      this.recordHistorySample(avgBrain);
    }
  }

  private updateSpine(org: Organism): void {
    const spine = org.spine;
    const segLen = 5.2 + org.genome.bodySize * 4.0;
    spine[0]!.x = org.x;
    spine[0]!.y = org.y;

    const waveAmp = 0.22 + org.genome.finLength * 0.14;
    for (let i = 1; i < spine.length; i++) {
      const prev = spine[i - 1]!;
      const cur = spine[i]!;
      let dx = cur.x - prev.x;
      let dy = cur.y - prev.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      dx /= dist;
      dy /= dist;

      // Subtle lateral swimming undulation increasing toward tail
      const wave = Math.sin(org.swimPhase - i * 0.75) * waveAmp * (i / spine.length);
      const perpX = -dy;
      const perpY = dx;
      const nx = dx + perpX * wave * 0.28;
      const ny = dy + perpY * wave * 0.28;
      const nLen = Math.hypot(nx, ny) || 1;

      cur.x = prev.x + (nx / nLen) * segLen;
      cur.y = prev.y + (ny / nLen) * segLen;
    }
  }

  private recordHistorySample(avgBrainActivity = 0.5): void {
    let grazers = 0;
    let omnivores = 0;
    let predators = 0;
    const cladeCounts: Record<number, number> = {};

    for (let i = 0; i < this.organisms.length; i++) {
      const o = this.organisms[i]!;
      const arch = getDietArchetype(o.genome.diet);
      if (arch === 'grazer') grazers++;
      else if (arch === 'omnivore') omnivores++;
      else predators++;
      cladeCounts[o.cladeId] = (cladeCounts[o.cladeId] ?? 0) + 1;
    }

    let activeSpecies = 0;
    for (const c of this.clades.values()) {
      if (c.currentCount > 0) activeSpecies++;
    }

    this.history.push({
      tick: this.tick,
      time: this.simTime,
      total: this.organisms.length,
      grazers,
      omnivores,
      predators,
      speciesCount: activeSpecies,
      avgNutrient: this.fluid.averageNutrient,
      avgBrainActivity,
      cladeCounts,
    });
    if (this.history.length > 160) {
      this.history.shift();
    }
  }

  public getActiveSpeciesCount(): number {
    let count = 0;
    for (const c of this.clades.values()) {
      if (c.currentCount > 0) count++;
    }
    return count;
  }
}

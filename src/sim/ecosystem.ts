import { BiomeId, BiomePreset, getBiomePreset, instantiateBiomeVents } from './biomes';
import {
  createHarmonicGate,
  createVortexTurbine,
  HarmonicGate,
  VortexTurbine,
} from './conductor';
import { AbyssalFloraField } from './flora';
import { FluidField, ThermalVent } from './fluidField';
import {
  cloneGenome,
  createArchetypeGenome,
  createLeviathanGenome,
  crossoverGenomes,
  DietArchetype,
  geneticDistance,
  Genome,
  getDietArchetype,
  MusicalVoice,
  mutateGenome,
} from './genome';
import { clamp, hslToRgb, Rng, wrapAngle } from './math';
import { NeuralNet, NN_HIDDEN_COUNT, NN_INPUT_COUNT, NN_OUTPUT_COUNT } from './neuralNet';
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
  isLeviathan: boolean;

  x: number;
  y: number;
  /** Pelagic depth stratum in [-1, 1] used for 3D Bathyscaphe Dive perspective */
  z: number;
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
  mealsEaten: number;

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
  avgBodySize: number;
  avgDiet: number;
  choirSync: number;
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
  type: 'sing' | 'birth' | 'hunt' | 'feed' | 'whale' | 'gate';
  organismId: number;
  cladeId: number;
  voice: MusicalVoice;
  nx: number; // 0..1 stereo pan position
  ny: number; // 0..1 depth pitch/filter hint
  intensity: number; // 0..1
  pitchFactor: number; // 0..1 derived from size/hue/energy
}

export interface PilotControlState {
  organismId: number | null;
  steer: number; // -1..1
  thrust: number; // 0..1
  targetAngle: number | null; // optional touch-joystick / vector heading
  singRequested: boolean;
  lungeRequested: boolean;
  lungeTimer: number;
}

export type OceanEventKind = 'plankton_rain' | 'jetstream' | 'choir_wave' | 'leviathan';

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
  public readonly flora: AbyssalFloraField;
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
  public gates: HarmonicGate[] = [];
  public turbines: VortexTurbine[] = [];
  public audioEvents: AudioTriggerEvent[] = [];

  public tick = 0;
  public simTime = 0;
  public maxGeneration = 1;
  public totalBirths = 0;
  public totalDeaths = 0;
  public choirSynchrony = 0;
  public tiltX = 0;
  public tiltY = 0;
  public pilot: PilotControlState = {
    organismId: null,
    steer: 0,
    thrust: 0,
    targetAngle: null,
    singRequested: false,
    lungeRequested: false,
    lungeTimer: 0,
  };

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
    this.flora = new AbyssalFloraField(worldWidth, worldHeight);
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
    const floraHue =
      biomeId === 'thermal' ? 32 : biomeId === 'abyss' ? 204 : biomeId === 'reef' ? 168 : 182;
    this.flora.generate((seed ?? Math.floor(Math.random() * 1e7)) + 17, floraHue);
    this.organisms = [];
    this.clades.clear();
    this.history = [];
    this.fieldNotes = [];
    this.lures = [];
    this.shockwaves = [];
    this.gates = [];
    this.turbines = [];
    this.audioEvents = [];
    this.genusCounts.clear();
    this.pilot.organismId = null;
    this.choirSynchrony = 0;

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
    initialEnergyRatio = 0.72,
    isLeviathan = false
  ): Organism {
    const id = this.nextOrgId++;
    const angle = this.rng.range(-Math.PI, Math.PI);
    const maxEnergy = isLeviathan ? 620 : 115 + genome.bodySize * 68;
    const energy = maxEnergy * clamp(initialEnergyRatio, 0.25, 1.0);
    const segLen = isLeviathan ? 15.5 : 5.5 + genome.bodySize * 4.2;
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
      isLeviathan,
      x,
      y,
      z: isLeviathan ? this.rng.range(-0.18, 0.18) : this.rng.range(-0.88, 0.88),
      vx: Math.cos(angle) * (isLeviathan ? 24 : 18),
      vy: Math.sin(angle) * (isLeviathan ? 24 : 18),
      angle,
      angularVel: 0,
      energy,
      maxEnergy,
      age: 0,
      maxAge: isLeviathan ? 540 : 145 + genome.bodySize * 55 + this.rng.range(-20, 30),
      offspringCount: 0,
      swimPhase: this.rng.range(0, Math.PI * 2),
      pacemakerPhase: this.rng.range(0, Math.PI * 2),
      glow: isLeviathan ? 0.78 : 0.25,
      singCooldown: isLeviathan ? 0.2 : this.rng.range(0.5, 2.5),
      biteCooldown: 0,
      reproCooldown: isLeviathan ? 45 : 6,
      eatFlash: 0,
      mealsEaten: 0,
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
   * Summon a colossal, 14-segment glowing Abyssal Leviathan that emits
   * deep whale-song formant calls and sweeping fluid wakes.
   */
  public summonLeviathan(x?: number, y?: number): Organism {
    const g = createLeviathanGenome(this.rng);
    const names = ['Cetos-Prime', 'Pelagios-Rex', 'Abysso-Vela', 'Nautilus-Aurelia', 'Siren-Prime'];
    const name = this.rng.pick(names);
    const clade = this.createClade(g, null, name);
    const sx = clamp(x ?? this.rng.range(240, this.worldWidth - 240), 120, this.worldWidth - 120);
    const sy = clamp(y ?? this.rng.range(180, this.worldHeight - 220), 120, this.worldHeight - 160);
    const lev = this.spawnOrganism(g, clade, sx, sy, 1, 0.95, true);

    const rgb = hslToRgb(g.hue, 0.95, 0.62);
    this.fluid.addForce(sx, sy, Math.cos(lev.angle) * 140, Math.sin(lev.angle) * 140, 145, [
      rgb[0] * 0.75,
      rgb[1] * 0.75,
      rgb[2] * 0.75,
    ]);
    this.audioEvents.push({
      type: 'whale',
      organismId: lev.id,
      cladeId: lev.cladeId,
      voice: 4,
      nx: clamp(sx / this.worldWidth, 0, 1),
      ny: clamp(sy / this.worldHeight, 0, 1),
      intensity: 0.95,
      pitchFactor: 0.3,
    });
    this.addFieldNote(
      'event',
      `Abyssal Leviathan ${clade.name} ascended from the hadal trench.`,
      g.hue
    );
    return lev;
  }

  /**
   * Immediately divide a tracked organism into a mutated daughter specimen.
   */
  public forceMitosis(organismId: number): Organism | null {
    const org = this.getOrganismById(organismId);
    if (!org) return null;
    const childGenome = mutateGenome(
      org.genome,
      this.rng,
      Math.max(0.22, this.biome.mutationRate * 1.4),
      Math.max(0.28, this.biome.mutationStrength * 1.2)
    );
    org.energy = Math.max(org.maxEnergy * 0.45, org.energy * 0.65);
    org.offspringCount++;
    const clade = this.clades.get(org.cladeId) ?? this.createClade(childGenome, null);
    const offsetAng = org.angle + Math.PI + this.rng.range(-0.5, 0.5);
    const child = this.spawnOrganism(
      childGenome,
      clade,
      clamp(org.x + Math.cos(offsetAng) * 24, 30, this.worldWidth - 30),
      clamp(org.y + Math.sin(offsetAng) * 24, 30, this.worldHeight - 30),
      org.generation + 1,
      0.76,
      false
    );
    const rgb = hslToRgb(childGenome.hue, 0.95, 0.62);
    this.fluid.addForce(child.x, child.y, 0, -24, 58, [rgb[0] * 0.7, rgb[1] * 0.7, rgb[2] * 0.7]);
    this.audioEvents.push({
      type: 'birth',
      organismId: child.id,
      cladeId: child.cladeId,
      voice: childGenome.musicalVoice,
      nx: clamp(child.x / this.worldWidth, 0, 1),
      ny: clamp(child.y / this.worldHeight, 0, 1),
      intensity: 0.68,
      pitchFactor: 0.75,
    });
    this.addFieldNote(
      'hybrid',
      `Induced mitosis on ${org.speciesName} #${org.id} — Gen ${child.generation} daughter spawned.`,
      childGenome.hue
    );
    return child;
  }

  /** Set phone gyroscope tilt acceleration vector in [-1, 1]. */
  public setTiltGravity(tx: number, ty: number): void {
    this.tiltX = clamp(tx, -1, 1);
    this.tiltY = clamp(ty, -1, 1);
  }

  /** Trigger dramatic ecological phenomena across the basin. */
  public triggerOceanEvent(kind: OceanEventKind): void {
    if (kind === 'plankton_rain') {
      for (let i = 0; i < 14; i++) {
        const x = this.rng.range(80, this.worldWidth - 80);
        const y = this.rng.range(45, this.worldHeight * 0.42);
        this.fluid.addNutrient(x, y, 0.72, 120);
        this.fluid.addForce(x, y, this.rng.range(-25, 25), 95, 85, [0.1, 0.52, 0.45]);
      }
      this.addFieldNote('event', 'Marine Snowfall Bloom — rich golden-emerald plankton showers the basin.', 164);
    } else if (kind === 'jetstream') {
      const dir = this.rng.next() < 0.5 ? 1 : -1;
      const bandY = this.rng.range(this.worldHeight * 0.28, this.worldHeight * 0.72);
      for (let i = 0; i < 10; i++) {
        const x = (i / 9) * (this.worldWidth - 160) + 80;
        const waveY = bandY + Math.sin(i * 0.9) * 85;
        this.fluid.addForce(x, waveY, dir * 240, Math.cos(i * 0.9) * 95, 115, [0.12, 0.44, 0.68]);
      }
      this.addFieldNote('event', 'Hadal Jetstream Surge — high-velocity shear current sweeps across the basin.', 198);
    } else if (kind === 'choir_wave') {
      // Phase-align creatures radially from center so a glowing musical ripple cascades outward!
      const cx = this.worldWidth * 0.5;
      const cy = this.worldHeight * 0.5;
      for (let i = 0; i < this.organisms.length; i++) {
        const o = this.organisms[i]!;
        const dist = Math.hypot(o.x - cx, o.y - cy);
        o.pacemakerPhase = -dist * 0.012;
        o.glow = Math.min(1, o.glow + 0.55);
        o.singCooldown = Math.min(o.singCooldown, dist * 0.0022);
      }
      this.addFieldNote('event', 'Bioluminescent Choir Cascade — organisms phase-locked into a harmonic wave.', 184);
    } else if (kind === 'leviathan') {
      this.summonLeviathan();
    }
  }

  /** Conductor Mode: place (or tap existing to remove) a resonant Harmonic Gate. */
  public toggleHarmonicGate(x: number, y: number): { action: 'added' | 'removed'; gate?: HarmonicGate } {
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i]!;
      if (Math.hypot(g.x - x, g.y - y) < g.radius * 0.95) {
        this.gates.splice(i, 1);
        return { action: 'removed' };
      }
    }
    const gate = createHarmonicGate(
      this.nextFxId++,
      clamp(x, 60, this.worldWidth - 60),
      clamp(y, 60, this.worldHeight - 80),
      this.gates.length
    );
    this.gates.push(gate);
    if (this.gates.length > 8) this.gates.shift();
    const rgb = hslToRgb(gate.hue, 0.95, 0.6);
    this.fluid.addForce(gate.x, gate.y, 0, 0, 72, [rgb[0] * 0.55, rgb[1] * 0.55, rgb[2] * 0.55]);
    return { action: 'added', gate };
  }

  /** Conductor Mode: place (or tap existing to flip direction) a swirling Vortex Turbine. */
  public toggleVortexTurbine(x: number, y: number): { action: 'added' | 'flipped'; turbine: VortexTurbine } {
    for (let i = 0; i < this.turbines.length; i++) {
      const t = this.turbines[i]!;
      if (Math.hypot(t.x - x, t.y - y) < t.radius * 0.9) {
        t.direction = t.direction === 1 ? -1 : 1;
        t.hue = t.direction === 1 ? 188 : 34;
        return { action: 'flipped', turbine: t };
      }
    }
    const turbine = createVortexTurbine(
      this.nextFxId++,
      clamp(x, 70, this.worldWidth - 70),
      clamp(y, 70, this.worldHeight - 90),
      this.turbines.length
    );
    this.turbines.push(turbine);
    if (this.turbines.length > 6) this.turbines.shift();
    return { action: 'added', turbine };
  }

  public clearConductorNodes(): void {
    this.gates.length = 0;
    this.turbines.length = 0;
  }

  /**
   * Live Brain Surgery: Hebbian positive reinforcement strengthens active neural pathways
   * and rewards the creature with a glowing energy treat.
   */
  public reinforceOrganismBrain(organismId: number): boolean {
    const org = this.getOrganismById(organismId);
    if (!org) return false;
    const w = org.genome.weights;
    const inp = org.brain.inputs;
    const hid = org.brain.hidden;
    const out = org.brain.outputs;
    const lr = 0.22;

    for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
      const row = h * NN_INPUT_COUNT;
      for (let i = 0; i < NN_INPUT_COUNT; i++) {
        w[row + i] = clamp(w[row + i]! + lr * inp[i]! * hid[h]!, -3.5, 3.5);
      }
    }
    const w2Offset = NN_INPUT_COUNT * NN_HIDDEN_COUNT + NN_HIDDEN_COUNT;
    for (let o = 0; o < NN_OUTPUT_COUNT; o++) {
      const row = w2Offset + o * NN_HIDDEN_COUNT;
      for (let h = 0; h < NN_HIDDEN_COUNT; h++) {
        w[row + h] = clamp(w[row + h]! + lr * hid[h]! * out[o]!, -3.5, 3.5);
      }
    }

    org.energy = Math.min(org.maxEnergy, org.energy + org.maxEnergy * 0.18);
    org.glow = 1.0;
    org.eatFlash = 1.0;
    this.audioEvents.push({
      type: 'sing',
      organismId: org.id,
      cladeId: org.cladeId,
      voice: org.genome.musicalVoice,
      nx: clamp(org.x / this.worldWidth, 0, 1),
      ny: clamp(org.y / this.worldHeight, 0, 1),
      intensity: 0.78,
      pitchFactor: 0.85,
    });
    return true;
  }

  /** Live Brain Surgery: apply targeted neural synapse mutation to shift personality live. */
  public mutateOrganismBrain(organismId: number): boolean {
    const org = this.getOrganismById(organismId);
    if (!org) return false;
    const w = org.genome.weights;
    for (let i = 0; i < w.length; i++) {
      if (this.rng.next() < 0.28) {
        w[i] = clamp(w[i]! + this.rng.gaussian() * 0.55, -3.5, 3.5);
      }
    }
    org.glow = 1.0;
    return true;
  }

  /** Room-Audio / Microphone Reactivity: translate bass/mid/treble energy into live ocean dynamics. */
  public applyMicReaction(bass: number, mid: number, treble: number): void {
    if (bass > 0.52) {
      // Bass kick erupts hydrothermal plumes from seafloor vents
      for (let i = 0; i < this.vents.length; i++) {
        const v = this.vents[i]!;
        this.fluid.addForce(
          v.x,
          v.y,
          this.rng.range(-45, 45),
          -185 * bass,
          115,
          [0.45 * bass, 0.22 * bass, 0.08 * bass],
          true
        );
      }
    }
    if (mid > 0.35 && this.tick % 3 === 0) {
      const rx = this.rng.range(180, this.worldWidth - 180);
      const ry = this.rng.range(140, this.worldHeight - 160);
      const ang = this.simTime * 1.4;
      this.fluid.addForce(
        rx,
        ry,
        Math.cos(ang) * 110 * mid,
        Math.sin(ang) * 110 * mid,
        95,
        [0.08 * mid, 0.36 * mid, 0.48 * mid],
        true
      );
    }
    if (treble > 0.45) {
      // Treble shimmers organisms and flora tips
      for (let i = 0; i < this.organisms.length; i += 3) {
        this.organisms[i]!.glow = Math.min(1, this.organisms[i]!.glow + treble * 0.22);
      }
    }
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

    // 1b. Step Vortex Turbines (inject continuous swirling current gyres)
    for (let i = 0; i < this.turbines.length; i++) {
      const turb = this.turbines[i]!;
      turb.spinPhase += safeDt * 3.4 * turb.direction;
      if (this.tick % 2 === 0) {
        const spokes = 4;
        const rgb = hslToRgb(turb.hue, 0.88, 0.56);
        for (let s = 0; s < spokes; s++) {
          const a = turb.spinPhase + (s / spokes) * Math.PI * 2;
          const sx = turb.x + Math.cos(a) * (turb.radius * 0.72);
          const sy = turb.y + Math.sin(a) * (turb.radius * 0.72);
          // Tangential swirl vector
          const tx = -Math.sin(a) * turb.direction * turb.strength;
          const ty = Math.cos(a) * turb.direction * turb.strength;
          this.fluid.addForce(sx, sy, tx * 0.42, ty * 0.42, 62, [
            rgb[0] * 0.14,
            rgb[1] * 0.14,
            rgb[2] * 0.14,
          ]);
        }
      }
    }

    // 1c. Decay Harmonic Gate pulses and per-organism cooldowns
    for (let i = 0; i < this.gates.length; i++) {
      const gate = this.gates[i]!;
      gate.pulse = Math.max(0, gate.pulse - safeDt * 1.45);
      for (const [orgId, cd] of gate.cooldownMap.entries()) {
        if (cd <= safeDt) gate.cooldownMap.delete(orgId);
        else gate.cooldownMap.set(orgId, cd - safeDt);
      }
    }

    // 2. Apply optional gyroscope phone-tilt current sloshing & step Navier-Stokes fluid
    if (Math.abs(this.tiltX) > 0.04 || Math.abs(this.tiltY) > 0.04) {
      const fx = this.tiltX * 155 * safeDt;
      const fy = this.tiltY * 155 * safeDt;
      for (let i = 0; i < this.fluid.size; i++) {
        this.fluid.vx[i] = clamp(this.fluid.vx[i]! + fx, -360, 360);
        this.fluid.vy[i] = clamp(this.fluid.vy[i]! + fy, -360, 360);
      }
      if (this.tick % 4 === 0) {
        this.fluid.pushGpuSplat(
          this.worldWidth * (0.5 - this.tiltX * 0.3),
          this.worldHeight * (0.5 - this.tiltY * 0.3),
          this.tiltX * 90,
          this.tiltY * 90,
          260,
          [0.03, 0.14, 0.2]
        );
      }
    }

    this.fluid.step(safeDt, {
      vorticityStrength: this.biome.vorticityStrength,
      velocityDamping: this.biome.velocityDamping,
      nutrientRegen: this.biome.nutrientRegen,
      vents: this.vents,
      ambientSwirl: this.biome.ambientSwirl,
      time: this.simTime,
    });

    // 2b. Step fluid-coupled seafloor kelp, sea-fans & anemones
    this.flora.step(this.fluid, safeDt, this.simTime);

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
      let kuramotoSinSum = 0;
      let kuramotoCount = 0;

      for (let j = 0; j < neighbors.length; j++) {
        const other = neighbors[j]!;
        if (other.id === org.id || deadIds.has(other.id)) continue;
        const dx = other.x - org.x;
        const dy = other.y - org.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.001 || dist > g.sensorRange) continue;

        const isSameClade = other.cladeId === org.cladeId;
        if (isSameClade) {
          // Kuramoto oscillator coupling: nearby kin synchronize their bioluminescent choir!
          kuramotoSinSum += Math.sin(other.pacemakerPhase - org.pacemakerPhase);
          kuramotoCount++;
        }

        const relAngle = wrapAngle(Math.atan2(dy, dx) - org.angle);
        if (Math.abs(relAngle) > g.sensorFov) continue;

        const otherIsThreat =
          other.genome.diet > 0.56 &&
          other.genome.bodySize >= g.bodySize * 0.85 &&
          !isSameClade &&
          !org.isLeviathan;
        const otherIsPrey =
          g.diet > 0.42 &&
          !isSameClade &&
          !other.isLeviathan &&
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

      if (kuramotoCount > 0) {
        org.pacemakerPhase += (kuramotoSinSum / kuramotoCount) * 1.45 * safeDt;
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
      let thrustOut = (out[0]! + 1) * 0.5; // 0..1
      let steerOut = out[1]!; // -1..1
      let glowOut = (out[2]! + 1) * 0.5; // 0..1
      let chemOut = (out[3]! + 1) * 0.5; // 0..1
      const reproOut = (out[4]! + 1) * 0.5; // 0..1

      // Direct Pilot Mode motor cortex override
      const isPiloted = this.pilot.organismId === org.id;
      let isLunging = false;
      if (isPiloted) {
        if (this.pilot.targetAngle !== null) {
          const diff = wrapAngle(this.pilot.targetAngle - org.angle);
          steerOut = clamp(diff * 2.4, -1, 1);
        } else {
          steerOut = clamp(this.pilot.steer, -1, 1);
        }
        thrustOut = clamp(0.18 + this.pilot.thrust * 0.95, 0, 1.15);
        if (this.pilot.singRequested) {
          glowOut = 1.0;
          chemOut = 1.0;
          org.singCooldown = 0;
          this.pilot.singRequested = false;
        }
        if (this.pilot.lungeRequested) {
          this.pilot.lungeRequested = false;
          this.pilot.lungeTimer = 0.34;
          org.biteCooldown = 0;
          org.eatFlash = 0.85;
          org.vx += Math.cos(org.angle) * 165;
          org.vy += Math.sin(org.angle) * 165;
          const rgb = hslToRgb(g.hue, 0.95, 0.65);
          this.fluid.addForce(
            org.x,
            org.y,
            Math.cos(org.angle) * 120,
            Math.sin(org.angle) * 120,
            64,
            [rgb[0] * 0.65, rgb[1] * 0.65, rgb[2] * 0.65],
            true
          );
        }
        if (this.pilot.lungeTimer > 0) {
          this.pilot.lungeTimer = Math.max(0, this.pilot.lungeTimer - safeDt);
          isLunging = true;
          thrustOut = 1.35;
        }
      }

      brainActivityAccum +=
        (Math.abs(out[0]!) + Math.abs(out[1]!) + Math.abs(out[2]!) + Math.abs(out[3]!)) * 0.25;

      // Temperature accelerates/slows metabolic pace subtly (Q10 biological effect)
      const thermalFactor = clamp(1 + localTemp * 0.35, 0.72, 1.42);

      // Steering & propulsion physics
      const turnRate = (org.isLeviathan ? 1.35 : 2.7 + g.finSpan * 1.15) / (0.65 + g.bodySize * 0.45);
      org.angularVel = org.angularVel * 0.72 + steerOut * turnRate * 0.28;
      org.angle = wrapAngle(org.angle + org.angularVel * safeDt * (isPiloted ? 2.8 : 2.2));

      const thrustForce =
        (42 + g.finLength * 56) * g.metabolism * thermalFactor * (0.28 + thrustOut * 0.92) * (isPiloted ? 1.25 : 1);
      const ax = Math.cos(org.angle) * thrustForce;
      const ay = Math.sin(org.angle) * thrustForce;

      // Fluid coupling + quadratic/linear water drag
      const drag = Math.pow(0.955 - Math.min(0.025, g.bodySize * 0.008), safeDt * 60);
      org.vx = (org.vx + (ax + (fvx - org.vx) * 1.65) * safeDt) * drag;
      org.vy = (org.vy + (ay + (fvy - org.vy) * 1.65) * safeDt) * drag;

      const maxSpeed =
        (98 + g.finLength * 42) * g.metabolism * (isPiloted ? (isLunging ? 1.95 : 1.35) : 1);
      const curSpeed = Math.hypot(org.vx, org.vy);
      if (curSpeed > maxSpeed) {
        org.vx = (org.vx / curSpeed) * maxSpeed;
        org.vy = (org.vy / curSpeed) * maxSpeed;
      }

      org.x += org.vx * safeDt;
      org.y += org.vy * safeDt;

      // Soft cushioned abyssal basin boundary
      const margin = org.isLeviathan ? 72 : 44;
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

      // Gently undulate 3D pelagic depth stratum for Bathyscaphe Dive perspective
      org.z = clamp(
        org.z + Math.sin(this.simTime * 0.45 + org.id * 1.13) * 0.08 * safeDt,
        -0.92,
        0.92
      );

      // Conductor Mode: detect organisms swimming through placed Harmonic Gates!
      if (this.gates.length > 0) {
        for (let gi = 0; gi < this.gates.length; gi++) {
          const gate = this.gates[gi]!;
          if (gate.cooldownMap.has(org.id)) continue;
          const dist = Math.hypot(org.x - gate.x, org.y - gate.y);
          if (dist < gate.radius) {
            gate.cooldownMap.set(org.id, 2.2);
            gate.pulse = 1.0;
            gate.triggerCount++;
            org.glow = 1.0;
            org.vx += Math.cos(org.angle) * 28;
            org.vy += Math.sin(org.angle) * 28;
            const rgb = hslToRgb(gate.hue, 0.96, 0.65);
            this.fluid.pushGpuSplat(
              gate.x,
              gate.y,
              org.vx * 0.5,
              org.vy * 0.5,
              68,
              [rgb[0] * 0.55, rgb[1] * 0.55, rgb[2] * 0.55]
            );
            if (emitAudio && this.audioEvents.length < 24) {
              this.audioEvents.push({
                type: 'gate',
                organismId: org.id,
                cladeId: org.cladeId,
                voice: 3,
                nx: clamp(gate.x / this.worldWidth, 0, 1),
                ny: clamp(gate.y / this.worldHeight, 0, 1),
                intensity: 0.85,
                pitchFactor: gate.noteDegree,
              });
            }
          }
        }
      }

      // Advance undulating swim phase & update articulated spine IK
      org.swimPhase += safeDt * (org.isLeviathan ? 2.4 + thrustOut * 2.8 : 3.8 + thrustOut * 6.5 + curSpeed * 0.045);
      this.updateSpine(org);

      // Inject swim vortex & bioluminescent wake into GPU fluid
      if (emitAudio && (org.isLeviathan || (this.tick + org.id) % 3 === 0)) {
        const tail = org.spine[org.spine.length - 1]!;
        const rgb = hslToRgb(g.hue, 0.92, 0.56);
        const wakeGlow = (org.isLeviathan ? 0.24 : 0.07 + org.glow * 0.3) * (0.65 + Math.min(2.2, g.bodySize) * 0.25);
        this.fluid.pushGpuSplat(
          tail.x,
          tail.y,
          -Math.cos(org.angle) * (org.isLeviathan ? 62 : 16 + thrustOut * 30),
          -Math.sin(org.angle) * (org.isLeviathan ? 62 : 16 + thrustOut * 30),
          org.isLeviathan ? 74 : 22 + g.bodySize * 12,
          [rgb[0] * wakeGlow, rgb[1] * wakeGlow, rgb[2] * wakeGlow]
        );
      }

      // Bioluminescence glow & musical singing trigger
      const targetGlow = clamp(glowOut * 0.85 + org.eatFlash * 0.45, 0.08, 1);
      org.glow += (targetGlow - org.glow) * clamp(safeDt * 6.5, 0, 1);

      if ((glowOut > 0.72 || (org.isLeviathan && Math.sin(org.pacemakerPhase) > 0.92)) && org.singCooldown <= 0) {
        org.singCooldown = org.isLeviathan
          ? this.rng.range(6.5, 11.5)
          : clamp(2.1 / g.pulseFreq + this.rng.range(0.4, 2.2), 0.9, 6.5);
        org.glow = Math.min(1, org.glow + 0.38);
        if (emitAudio && this.audioEvents.length < 24) {
          this.audioEvents.push({
            type: org.isLeviathan ? 'whale' : 'sing',
            organismId: org.id,
            cladeId: org.cladeId,
            voice: org.isLeviathan ? 4 : g.musicalVoice,
            nx: clamp(org.x / this.worldWidth, 0, 1),
            ny: clamp(org.y / this.worldHeight, 0, 1),
            intensity: org.isLeviathan ? 0.92 : clamp(0.32 + glowOut * 0.55, 0.2, 1),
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

      // Feeding: predation on nearby smaller/edible prey (post-movement accurate mouth reach)
      const canHunt = isPiloted || g.diet > 0.44;
      if (canHunt && org.biteCooldown <= 0) {
        let targetPrey: Organism | null = null;
        let targetDist = Infinity;

        if (isPiloted) {
          // Piloted organisms can actively hunt & devour smaller/comparable creatures on contact or lunge!
          const mouthX = org.x + Math.cos(org.angle) * (6 + g.bodySize * 5.5);
          const mouthY = org.y + Math.sin(org.angle) * (6 + g.bodySize * 5.5);
          const searchR = 26 + g.bodySize * 18 + (isLunging ? 18 : 0);
          const nearBite = this.spatialHash.queryRadius(mouthX, mouthY, searchR, this.queryBuf);
          const maxEdibleScale = org.isLeviathan
            ? 10.0
            : isLunging
            ? 1.55
            : g.diet >= 0.35
            ? 1.4
            : 1.18;

          for (let bi = 0; bi < nearBite.length; bi++) {
            const cand = nearBite[bi]!;
            if (cand.id === org.id || deadIds.has(cand.id) || cand.isLeviathan) continue;
            if (cand.genome.bodySize > g.bodySize * maxEdibleScale) continue;
            const dMouth = Math.hypot(cand.x - mouthX, cand.y - mouthY);
            const biteR = 16 + (g.bodySize + cand.genome.bodySize) * 9.5 + (isLunging ? 12 : 0);
            if (dMouth <= biteR && dMouth < targetDist) {
              targetDist = dMouth;
              targetPrey = cand;
            }
          }
        } else if (nearestPrey && !deadIds.has(nearestPrey.id)) {
          const liveDist = Math.hypot(nearestPrey.x - org.x, nearestPrey.y - org.y);
          const biteRange = 16 + (g.bodySize + nearestPrey.genome.bodySize) * 9.5;
          if (liveDist <= biteRange) {
            targetPrey = nearestPrey;
            targetDist = liveDist;
          }
        }

        if (targetPrey) {
          const predEfficiency = isPiloted
            ? 1.0
            : clamp((g.diet - 0.35) * 1.45, 0.25, 1.0);
          const damage = isPiloted
            ? (105 + g.bodySize * 48) * (isLunging ? 1.5 : 1.0)
            : (48 + g.bodySize * 30) * predEfficiency;
          targetPrey.energy -= damage;
          targetPrey.eatFlash = 1.0;
          org.biteCooldown = isPiloted ? 0.36 : 1.05 / g.metabolism;
          org.eatFlash = 1.0;

          if (targetPrey.energy <= 0) {
            deadIds.add(targetPrey.id);
            org.mealsEaten++;
            const energyGain = (38 + targetPrey.maxEnergy * 0.45) * predEfficiency;
            org.energy = Math.min(org.maxEnergy, org.energy + energyGain);
            if (isPiloted && !org.isLeviathan) {
              // Subtle apex growth reward as you eat in Pilot Mode!
              g.bodySize = Math.min(2.35, g.bodySize + 0.035);
            }
            // Bioluminescent predation burst in GPU fluid + crisp visual chomp ring
            const rgb = hslToRgb(g.hue, 0.95, 0.62);
            this.fluid.addForce(
              targetPrey.x,
              targetPrey.y,
              org.vx * 0.65,
              org.vy * 0.65,
              68,
              [rgb[0] * 0.95, rgb[1] * 0.95, rgb[2] * 0.95],
              true
            );
            this.fluid.addNutrient(targetPrey.x, targetPrey.y, 0.22, 65);
            if (this.shockwaves.length < 18) {
              this.shockwaves.push({
                id: this.nextFxId++,
                x: targetPrey.x,
                y: targetPrey.y,
                radius: 8,
                maxRadius: isPiloted ? 58 : 38,
                life: 0.42,
                maxLife: 0.42,
                hue: g.hue,
              });
            }
            if (emitAudio && this.audioEvents.length < 24) {
              this.audioEvents.push({
                type: 'hunt',
                organismId: org.id,
                cladeId: org.cladeId,
                voice: 2,
                nx: clamp(org.x / this.worldWidth, 0, 1),
                ny: clamp(org.y / this.worldHeight, 0, 1),
                intensity: isPiloted ? 0.95 : 0.72,
                pitchFactor: clamp(1 - (g.bodySize - 0.65) / 1.5, 0, 1),
              });
            }
          } else {
            org.energy = Math.min(org.maxEnergy, org.energy + damage * 0.45);
            // Visible non-lethal bite spark + knockback so every bite reads clearly!
            targetPrey.vx += Math.cos(org.angle) * 45;
            targetPrey.vy += Math.sin(org.angle) * 45;
            const rgb = hslToRgb(g.hue, 0.9, 0.6);
            this.fluid.pushGpuSplat(
              targetPrey.x,
              targetPrey.y,
              org.vx * 0.4,
              org.vy * 0.4,
              36,
              [rgb[0] * 0.6, rgb[1] * 0.6, rgb[2] * 0.6]
            );
            if (this.shockwaves.length < 18) {
              this.shockwaves.push({
                id: this.nextFxId++,
                x: targetPrey.x,
                y: targetPrey.y,
                radius: 5,
                maxRadius: 28,
                life: 0.28,
                maxLife: 0.28,
                hue: g.hue,
              });
            }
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
    const segLen = org.isLeviathan ? 15.5 : 5.2 + org.genome.bodySize * 4.0;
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
    let sizeSum = 0;
    let dietSum = 0;
    let cosPhaseSum = 0;
    let sinPhaseSum = 0;
    const cladeCounts: Record<number, number> = {};

    const n = this.organisms.length;
    for (let i = 0; i < n; i++) {
      const o = this.organisms[i]!;
      const arch = getDietArchetype(o.genome.diet);
      if (arch === 'grazer') grazers++;
      else if (arch === 'omnivore') omnivores++;
      else predators++;
      sizeSum += o.genome.bodySize;
      dietSum += o.genome.diet;
      cosPhaseSum += Math.cos(o.pacemakerPhase);
      sinPhaseSum += Math.sin(o.pacemakerPhase);
      cladeCounts[o.cladeId] = (cladeCounts[o.cladeId] ?? 0) + 1;
    }

    // Kuramoto global choir synchrony order parameter R in [0, 1]
    this.choirSynchrony = n > 0 ? Math.hypot(cosPhaseSum, sinPhaseSum) / n : 0;

    let activeSpecies = 0;
    for (const c of this.clades.values()) {
      if (c.currentCount > 0) activeSpecies++;
    }

    this.history.push({
      tick: this.tick,
      time: this.simTime,
      total: n,
      grazers,
      omnivores,
      predators,
      speciesCount: activeSpecies,
      avgNutrient: this.fluid.averageNutrient,
      avgBrainActivity,
      avgBodySize: n > 0 ? sizeSum / n : 1,
      avgDiet: n > 0 ? dietSum / n : 0.3,
      choirSync: this.choirSynchrony,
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

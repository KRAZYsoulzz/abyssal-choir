import { AbyssalSoundscape } from '../audio/soundscape';
import { ViewportCamera } from '../render/camera';
import { Ecosystem, Organism } from '../sim/ecosystem';
import { clamp } from '../sim/math';
import { drawNeuralNetwork } from './neuralCanvas';

export interface OvertureCallbacks {
  onSetDive3D(enabled: boolean): void;
  onSelectSpotlight(organismId: number | null): void;
  onComplete(wasRecording: boolean): void;
}

interface CinemaAct {
  start: number;
  end: number;
  eyebrow: string;
  caption: string;
}

const ACTS: readonly CinemaAct[] = [
  {
    start: 0,
    end: 9.0,
    eyebrow: 'ACT I · THE DARK & THE CURRENT',
    caption: 'Four thousand meters down, no sunlight reaches. Life is sculpted by current, chemistry, and light.',
  },
  {
    start: 9.0,
    end: 19.0,
    eyebrow: 'ACT II · A LIVING MIND',
    caption: 'Nothing here is scripted. Every creature thinks through a real 185-synapse neural network—learning to forage, flee, and school.',
  },
  {
    start: 19.0,
    end: 29.5,
    eyebrow: 'ACT III · THE CHOIR AWAKENS',
    caption: 'Every bioluminescent pulse is a note. Together, the ecosystem composes its own live soundtrack in real time.',
  },
  {
    start: 29.5,
    end: 40.5,
    eyebrow: 'ACT IV · ASCENT OF THE LEVIATHAN',
    caption: 'Stir the currents. Rewire a living brain. Breed 500 generations in seconds. Pilot a creature—or conduct the reef.',
  },
  {
    start: 40.5,
    end: 46.0,
    eyebrow: 'ABYSSAL CHOIR',
    caption: 'The ocean is alive—and now it is yours.',
  },
];

/**
 * Real-Time Coded 5-Act Cinematic Overture (~46s).
 * Choreographs the live Navier-Stokes fluid, real organisms, camera zooms,
 * live neural-net holographic PIP, Harmonic Gate, Leviathan whale call,
 * and 3D Bathyscaphe Dive glide before handing off seamlessly to interactive play.
 */
export class CinematicOverture {
  private active = false;
  private elapsed = 0;
  private readonly totalDuration = 46.0;
  private currentActIdx = -1;
  private spotlightOrgId: number | null = null;
  private voiceNarration = false;
  private recordingTrailer = false;

  private firedVortex1 = false;
  private firedVortex2 = false;
  private firedGateWave = false;
  private firedLeviathan = false;
  private firedDive3D = false;
  private firedReturn2D = false;

  private overlayEl: HTMLElement;
  private eyebrowEl: HTMLElement;
  private captionEl: HTMLElement;
  private progressFillEl: HTMLElement;
  private pipWrapEl: HTMLElement;
  private pipCanvas: HTMLCanvasElement;
  private pipTitleEl: HTMLElement;
  private titleCardEl: HTMLElement;

  constructor(
    private eco: Ecosystem,
    private camera: ViewportCamera,
    private sound: AbyssalSoundscape,
    private callbacks: OvertureCallbacks
  ) {
    this.overlayEl = document.getElementById('cinema-overlay')!;
    this.eyebrowEl = document.getElementById('cinema-eyebrow')!;
    this.captionEl = document.getElementById('cinema-caption')!;
    this.progressFillEl = document.getElementById('cinema-progress-fill')!;
    this.pipWrapEl = document.getElementById('cinema-brain-pip')!;
    this.pipCanvas = document.getElementById('cinema-brain-canvas') as HTMLCanvasElement;
    this.pipTitleEl = document.getElementById('cinema-brain-title')!;
    this.titleCardEl = document.getElementById('cinema-final-title')!;

    document.getElementById('btn-skip-cinema')?.addEventListener('click', () => {
      this.stop(true);
    });
  }

  public isActive(): boolean {
    return this.active;
  }

  public start(options?: { voiceNarration?: boolean; recordingTrailer?: boolean }): void {
    this.active = true;
    this.elapsed = 0;
    this.currentActIdx = -1;
    this.spotlightOrgId = null;
    this.voiceNarration = Boolean(options?.voiceNarration);
    this.recordingTrailer = Boolean(options?.recordingTrailer);

    this.firedVortex1 = false;
    this.firedVortex2 = false;
    this.firedGateWave = false;
    this.firedLeviathan = false;
    this.firedDive3D = false;
    this.firedReturn2D = false;

    document.body.classList.add('overture-playing');
    this.overlayEl.classList.add('active');
    this.pipWrapEl.classList.remove('visible');
    this.titleCardEl.classList.remove('visible');
    this.callbacks.onSetDive3D(false);
    this.callbacks.onSelectSpotlight(null);
    this.camera.resetView();
  }

  public stop(skipped = false): void {
    if (!this.active) return;
    this.active = false;
    document.body.classList.remove('overture-playing');
    this.overlayEl.classList.remove('active');
    this.pipWrapEl.classList.remove('visible');
    this.titleCardEl.classList.remove('visible');
    this.callbacks.onSetDive3D(false);
    this.callbacks.onSelectSpotlight(null);
    this.camera.resetView();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const wasRec = this.recordingTrailer && !skipped;
    this.recordingTrailer = false;
    this.callbacks.onComplete(wasRec);
  }

  public update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;

    const progress = clamp(this.elapsed / this.totalDuration, 0, 1);
    this.progressFillEl.style.width = `${(progress * 100).toFixed(2)}%`;

    // Determine active Act & update captions
    let actIdx = ACTS.length - 1;
    for (let i = 0; i < ACTS.length; i++) {
      if (this.elapsed >= ACTS[i]!.start && this.elapsed < ACTS[i]!.end) {
        actIdx = i;
        break;
      }
    }
    if (actIdx !== this.currentActIdx) {
      this.currentActIdx = actIdx;
      const act = ACTS[actIdx]!;
      this.eyebrowEl.textContent = act.eyebrow;
      this.captionEl.textContent = act.caption;
      if (this.voiceNarration) {
        this.speak(act.caption);
      }
    }

    const w = this.eco.worldWidth;
    const h = this.eco.worldHeight;

    // ===== ACT I: Colliding bioluminescent vortices =====
    if (this.elapsed > 0.8 && !this.firedVortex1) {
      this.firedVortex1 = true;
      this.eco.fluid.addForce(w * 0.28, h * 0.56, 220, -65, 145, [0.14, 0.72, 0.85], true);
      this.eco.fluid.addForce(w * 0.72, h * 0.46, -220, 65, 145, [0.12, 0.82, 0.62], true);
      this.sound.playDroplet(0.32, 0.42);
    }
    if (this.elapsed > 4.4 && !this.firedVortex2) {
      this.firedVortex2 = true;
      this.eco.fluid.addForce(w * 0.5, h * 0.82, 160, -175, 155, [0.16, 0.68, 0.92], true);
      this.eco.scatterNutrients(w * 0.5, h * 0.48);
      this.sound.playDroplet(0.68, 0.66);
    }

    // ===== ACT II: Smooth Microscope swoop + Holographic Living Brain PIP =====
    if (this.elapsed >= 9.0 && this.elapsed < 19.0) {
      let target: Organism | undefined =
        this.spotlightOrgId !== null ? this.eco.getOrganismById(this.spotlightOrgId) : undefined;
      if (!target && this.eco.organisms.length > 0) {
        // Pick a lively organism near the center of the basin
        let best: Organism = this.eco.organisms[0]!;
        let bestD = Infinity;
        for (const o of this.eco.organisms) {
          const d = Math.hypot(o.x - w * 0.5, o.y - h * 0.5);
          if (d < bestD) {
            bestD = d;
            best = o;
          }
        }
        target = best;
        this.spotlightOrgId = target.id;
        this.callbacks.onSelectSpotlight(target.id);
        this.pipTitleEl.textContent = `${target.speciesName} · LIVE MIND`;
      }
      if (target) {
        this.camera.focusOn(target.x, target.y, 2.32);
        this.pipWrapEl.classList.add('visible');
        drawNeuralNetwork(this.pipCanvas, target);
      }
    }

    // ===== ACT III: Pull back, deploy Harmonic Gate + Kuramoto Choir Wave =====
    if (this.elapsed >= 19.0 && !this.firedGateWave) {
      this.firedGateWave = true;
      this.pipWrapEl.classList.remove('visible');
      this.callbacks.onSelectSpotlight(null);
      this.camera.resetView();
      this.eco.toggleHarmonicGate(w * 0.5, h * 0.48);
      this.eco.triggerOceanEvent('choir_wave');
      this.sound.playDroplet(0.5, 0.88);
    }

    // ===== ACT IV: Summon Colossal Leviathan & plunge into 3D Bathyscaphe Dive =====
    if (this.elapsed >= 29.5 && !this.firedLeviathan) {
      this.firedLeviathan = true;
      const lev = this.eco.summonLeviathan(w * 0.46, h * 0.46);
      lev.z = -0.35;
      this.spotlightOrgId = lev.id;
    }
    if (this.elapsed >= 32.5 && !this.firedDive3D) {
      this.firedDive3D = true;
      this.callbacks.onSetDive3D(true);
    }

    // ===== ACT V: Return seamlessly to interactive basin + Final Title =====
    if (this.elapsed >= 40.5 && !this.firedReturn2D) {
      this.firedReturn2D = true;
      this.callbacks.onSetDive3D(false);
      this.camera.resetView();
      this.titleCardEl.classList.add('visible');
      this.sound.playDroplet(0.5, 0.72);
    }

    if (this.elapsed >= this.totalDuration) {
      this.stop(false);
    }
  }

  private speak(text: string): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 0.88;
      utter.pitch = 0.92;
      utter.volume = 0.82;
      window.speechSynthesis.speak(utter);
    } catch {
      // Speech synthesis optional
    }
  }
}

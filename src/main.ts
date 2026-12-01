import { AbyssalSoundscape } from './audio/soundscape';
import { ViewportCamera } from './render/camera';
import { FluidWebGLRenderer } from './render/fluidWebGL';
import { EcosystemOverlayRenderer } from './render/organismRenderer';
import { BIOME_PRESETS, BiomeId, ScaleName } from './sim/biomes';
import { Ecosystem, OceanEventKind, Organism } from './sim/ecosystem';
import { createArchetypeGenome, getDietArchetype, VOICE_NAMES } from './sim/genome';
import { clamp, hslCss } from './sim/math';
import { GeneLabController } from './ui/geneLab';
import { drawNeuralNetwork } from './ui/neuralCanvas';
import { drawPhylogenyTree, drawPopulationChart, drawTraitDriftChart } from './ui/phylogenyCanvas';
import { AbyssalRecorder } from './ui/recorder';

type ToolMode = 'stir' | 'nutrient' | 'thermal' | 'lure' | 'shockwave' | 'seed' | 'leviathan';

interface DeviceOrientationEventiOS extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

class AbyssalApp {
  private readonly eco: Ecosystem;
  private readonly camera: ViewportCamera;
  private readonly fluidRenderer: FluidWebGLRenderer;
  private readonly overlayRenderer: EcosystemOverlayRenderer;
  private readonly sound: AbyssalSoundscape;
  private readonly geneLab: GeneLabController;
  private readonly recorder: AbyssalRecorder;

  private readonly fluidCanvas: HTMLCanvasElement;
  private readonly ecoCanvas: HTMLCanvasElement;
  private readonly neuralCanvas: HTMLCanvasElement;
  private readonly phylogenyCanvas: HTMLCanvasElement;
  private readonly populationCanvas: HTMLCanvasElement;
  private readonly driftCanvas: HTMLCanvasElement;
  private readonly audioWaveCanvas: HTMLCanvasElement;

  private activeTool: ToolMode = 'stir';
  private simSpeed = 1;
  private selectedOrganismId: number | null = null;
  private evolutionOpen = false;
  private microscopeOpen = false;
  private audioOpen = false;
  private cinematicMode = false;
  private gyroEnabled = false;

  // Multi-touch pointer & pinch-zoom interaction state
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist: number | null = null;
  private lastPinchCenter: { x: number; y: number } | null = null;
  private pointerDown = false;
  private isPanning = false;
  private spaceHeld = false;
  private pointerButton = 0;
  private lastScreenX = 0;
  private lastScreenY = 0;
  private dragDistance = 0;
  private lastBrushAudioTime = 0;

  // Keyboard pilot controls
  private heldKeys = new Set<string>();

  // Frame loop timing & UI refresh throttling
  private lastFrameTs = performance.now();
  private renderTime = 0;
  private fpsSmooth = 60;
  private frameCounter = 0;
  private toastTimer: number | null = null;

  constructor() {
    this.fluidCanvas = document.getElementById('fluid-canvas') as HTMLCanvasElement;
    this.ecoCanvas = document.getElementById('ecosystem-canvas') as HTMLCanvasElement;
    this.neuralCanvas = document.getElementById('neural-canvas') as HTMLCanvasElement;
    this.phylogenyCanvas = document.getElementById('phylogeny-canvas') as HTMLCanvasElement;
    this.populationCanvas = document.getElementById('population-canvas') as HTMLCanvasElement;
    this.driftCanvas = document.getElementById('drift-canvas') as HTMLCanvasElement;
    this.audioWaveCanvas = document.getElementById('audio-wave-canvas') as HTMLCanvasElement;

    this.eco = new Ecosystem(1600, 960, 'tidepool', 20261130);
    this.camera = new ViewportCamera(this.eco.worldWidth, this.eco.worldHeight);
    this.fluidRenderer = new FluidWebGLRenderer(this.fluidCanvas);
    this.overlayRenderer = new EcosystemOverlayRenderer(
      this.ecoCanvas,
      this.eco.worldWidth,
      this.eco.worldHeight
    );
    this.sound = new AbyssalSoundscape();
    this.sound.setScale(this.eco.biome.defaultScale);
    this.recorder = new AbyssalRecorder();

    this.geneLab = new GeneLabController(this.eco, {
      onRelease: (genome, count, label) => {
        const cx = this.camera.x;
        const cy = this.camera.y;
        let lastOrg: Organism | null = null;
        for (let i = 0; i < count; i++) {
          const ox = clamp(cx + (Math.random() - 0.5) * 140, 60, this.eco.worldWidth - 60);
          const oy = clamp(cy + (Math.random() - 0.5) * 110, 60, this.eco.worldHeight - 60);
          lastOrg = this.eco.releaseCustomOrganism(genome, ox, oy, label);
        }
        this.sound.playDroplet(cx / this.eco.worldWidth, 0.72);
        this.showToast(`Released ${count}× ${label} into basin`);
        if (lastOrg && count === 1) {
          this.selectOrganism(lastOrg, false);
        }
      },
      onStatusMessage: (msg) => this.showToast(msg),
    });

    this.populateBiomeSelect();
    this.bindUI();
    this.bindCanvasInteraction();
    this.bindKeyboard();
    this.handleResize();
    this.refreshTopTelemetry();
    window.addEventListener('resize', () => this.handleResize());

    // Expose read-only runtime telemetry for diagnostics & automated browser verification
    (window as unknown as Record<string, unknown>).__ABYSSAL__ = {
      isWebGL2: this.fluidRenderer.isWebGL2,
      getStats: () => ({
        tick: this.eco.tick,
        population: this.eco.organisms.length,
        speciesCount: this.eco.getActiveSpeciesCount(),
        maxGeneration: this.eco.maxGeneration,
        biome: this.eco.biome.id,
        selectedOrganismId: this.selectedOrganismId,
        pilotedOrganismId: this.eco.pilot.organismId,
        audioInitialized: this.sound.isInitialized(),
        fps: Math.round(this.fpsSmooth),
        kineticEnergy: this.eco.fluid.totalKineticEnergy,
        choirSynchrony: this.eco.choirSynchrony,
        floraCount: this.eco.flora.plants.length,
        leviathanCount: this.eco.organisms.filter((o) => o.isLeviathan).length,
      }),
      selectFirstOrganism: () => {
        const org = this.eco.organisms[0];
        if (org) this.selectOrganism(org, true);
        return org?.id ?? null;
      },
      summonLeviathan: () => {
        const lev = this.eco.summonLeviathan(this.eco.worldWidth * 0.52, this.eco.worldHeight * 0.45);
        return lev.id;
      },
    };

    requestAnimationFrame((ts) => this.loop(ts));
  }

  private haptic(ms = 16): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  }

  private populateBiomeSelect(): void {
    const sel = document.getElementById('biome-select') as HTMLSelectElement;
    sel.innerHTML = BIOME_PRESETS.map(
      (b) => `<option value="${b.id}">${b.name}</option>`
    ).join('');
    sel.value = this.eco.biome.id;
  }

  private bindUI(): void {
    const veil = document.getElementById('onboarding-veil')!;
    const dismissVeil = async (enableAudio: boolean) => {
      veil.classList.add('dismissed');
      this.eco.stirCurrent(this.eco.worldWidth * 0.45, this.eco.worldHeight * 0.52, 16, -9);
      this.eco.stirCurrent(this.eco.worldWidth * 0.56, this.eco.worldHeight * 0.48, -14, 11);
      if (enableAudio) {
        const ok = await this.sound.enable();
        if (ok) {
          this.sound.playDroplet(0.5, 0.65);
          this.showToast('Audio synthesizer online · Stir the currents');
        }
      }
    };

    document.getElementById('btn-enter-audio')?.addEventListener('click', () => {
      void dismissVeil(true);
    });
    document.getElementById('btn-enter-silent')?.addEventListener('click', () => {
      void dismissVeil(false);
    });

    const biomeSel = document.getElementById('biome-select') as HTMLSelectElement;
    biomeSel.addEventListener('change', () => {
      this.switchBiome(biomeSel.value as BiomeId);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setSpeed(Number(btn.dataset.speed ?? '1'));
      });
    });

    // Abyssal Phenomena event triggers
    document.querySelectorAll<HTMLButtonElement>('[data-event]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.event as OceanEventKind;
        this.eco.triggerOceanEvent(kind);
        this.haptic(22);
        if (kind === 'choir_wave') {
          this.sound.playDroplet(0.5, 0.85);
          this.showToast('Bioluminescent Choir Cascade triggered');
        } else if (kind === 'jetstream') {
          this.sound.playShockwave(0.5);
          this.showToast('Hadal Jetstream Surge unleashed');
        } else if (kind === 'plankton_rain') {
          this.sound.playDroplet(0.5, 0.55);
          this.showToast('Marine Snowfall Bloom drifting down');
        } else if (kind === 'leviathan') {
          this.showToast('Abyssal Leviathan ascended from the trench');
        }
      });
    });

    document.getElementById('toggle-evolution')?.addEventListener('click', () => {
      this.setEvolutionOpen(!this.evolutionOpen);
    });
    document.getElementById('close-evolution')?.addEventListener('click', () => {
      this.setEvolutionOpen(false);
    });

    document.getElementById('close-microscope')?.addEventListener('click', () => {
      this.releaseMicroscope();
    });

    document.getElementById('toggle-genelab')?.addEventListener('click', () => {
      this.setAudioOpen(false);
      this.geneLab.toggle();
    });

    document.getElementById('toggle-audio')?.addEventListener('click', () => {
      this.setAudioOpen(!this.audioOpen);
    });

    document.getElementById('toggle-cinematic')?.addEventListener('click', () => {
      this.setCinematicMode(!this.cinematicMode);
    });
    document.getElementById('exit-cinematic')?.addEventListener('click', () => {
      this.setCinematicMode(false);
    });

    document.getElementById('btn-reset')?.addEventListener('click', () => {
      this.switchBiome(this.eco.biome.id);
    });

    document.getElementById('btn-reset-view')?.addEventListener('click', () => {
      this.exitPilotMode();
      this.releaseMicroscope(false);
      this.camera.resetView();
      this.showToast('Camera reset to full basin');
    });

    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setTool(btn.dataset.tool as ToolMode);
      });
    });

    // Microscope actions: Pilot, Force Mitosis, Solo Voice, Gene Lab transfer
    document.getElementById('btn-pilot-org')?.addEventListener('click', () => {
      if (this.selectedOrganismId === null) return;
      if (this.eco.pilot.organismId === this.selectedOrganismId) {
        this.exitPilotMode();
      } else {
        this.enterPilotMode(this.selectedOrganismId);
      }
    });

    document.getElementById('btn-pilot-sing')?.addEventListener('click', () => {
      if (this.eco.pilot.organismId !== null) {
        this.eco.pilot.singRequested = true;
        this.haptic(14);
      }
    });

    document.getElementById('btn-pilot-exit')?.addEventListener('click', () => {
      this.exitPilotMode();
    });

    document.getElementById('btn-force-mitosis')?.addEventListener('click', () => {
      if (this.selectedOrganismId === null) return;
      const child = this.eco.forceMitosis(this.selectedOrganismId);
      if (child) {
        this.haptic(18);
        this.showToast(`Mitosis complete · Gen ${child.generation} daughter spawned`);
      }
    });

    document.getElementById('btn-solo-voice')?.addEventListener('click', () => {
      if (this.selectedOrganismId === null) return;
      const currentSolo = this.sound.getSoloOrganismId();
      if (currentSolo === this.selectedOrganismId) {
        this.sound.setSoloOrganism(null);
        this.showToast('Full choir mix restored');
      } else {
        if (!this.sound.isInitialized()) void this.sound.enable();
        this.sound.setSoloOrganism(this.selectedOrganismId);
        this.showToast('Soloing tracked organism voice');
      }
      this.syncSoloButton();
    });

    document.getElementById('btn-send-parent-a')?.addEventListener('click', () => {
      const org = this.getSelectedOrganism();
      if (!org) return;
      this.geneLab.setParentFromOrganism('A', org);
      this.geneLab.open();
    });

    document.getElementById('btn-send-parent-b')?.addEventListener('click', () => {
      const org = this.getSelectedOrganism();
      if (!org) return;
      this.geneLab.setParentFromOrganism('B', org);
      this.geneLab.open();
    });

    // Audio & Studio controls
    const scaleSel = document.getElementById('audio-scale') as HTMLSelectElement;
    const volSlider = document.getElementById('audio-volume') as HTMLInputElement;
    const balSlider = document.getElementById('audio-balance') as HTMLInputElement;
    const quantCheck = document.getElementById('audio-quantize') as HTMLInputElement;
    const muteBtn = document.getElementById('btn-mute-audio')!;
    const recBtn = document.getElementById('btn-record-clip')!;
    const gyroBtn = document.getElementById('btn-tilt-gyro')!;

    scaleSel.addEventListener('change', () => {
      this.sound.setScale(scaleSel.value as ScaleName);
      this.showToast(`Scale set to ${scaleSel.value.toUpperCase()}`);
    });
    volSlider.addEventListener('input', () => {
      const v = Number(volSlider.value);
      this.sound.setVolume(v);
      document.getElementById('audio-vol-readout')!.textContent = `${Math.round(v * 100)}%`;
    });
    balSlider.addEventListener('input', () => {
      const b = Number(balSlider.value);
      this.sound.setChoirBalance(b);
      document.getElementById('audio-bal-readout')!.textContent = `${Math.round(b * 100)}%`;
    });
    quantCheck.addEventListener('change', () => {
      this.sound.setQuantize(quantCheck.checked);
    });
    muteBtn.addEventListener('click', async () => {
      if (!this.sound.isInitialized()) {
        await this.sound.enable();
      } else {
        this.sound.setMuted(!this.sound.isMuted());
      }
      muteBtn.textContent = this.sound.isMuted() ? 'Unmute' : 'Mute';
      muteBtn.classList.toggle('active', this.sound.isMuted());
    });

    document.getElementById('btn-snapshot-png')?.addEventListener('click', () => {
      this.recorder.captureSnapshot(this.fluidCanvas, this.ecoCanvas);
      this.showToast('Saved high-res PNG snapshot');
    });

    recBtn.addEventListener('click', async () => {
      if (this.recorder.isRecording()) {
        this.recorder.stopRecording();
        recBtn.classList.remove('recording');
        recBtn.textContent = '● Record Clip';
        this.showToast('Saved recorded video + audio clip');
      } else {
        if (!this.sound.isInitialized()) await this.sound.enable();
        const started = this.recorder.startRecording(
          this.fluidCanvas,
          this.ecoCanvas,
          this.sound.getAudioStream()
        );
        if (started) {
          recBtn.classList.add('recording');
          recBtn.textContent = '■ Stop Recording';
          this.showToast('Recording live video + procedural audio...');
        } else {
          this.showToast('Recording not supported in this browser');
        }
      }
    });

    gyroBtn.addEventListener('click', async () => {
      await this.toggleGyroTilt(gyroBtn);
    });
  }

  private async toggleGyroTilt(btn: HTMLElement): Promise<void> {
    if (this.gyroEnabled) {
      this.gyroEnabled = false;
      this.eco.setTiltGravity(0, 0);
      btn.classList.remove('active');
      btn.textContent = 'Enable Phone Tilt Currents';
      this.showToast('Phone tilt currents disabled');
      return;
    }

    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      this.showToast('Gyroscope unavailable on this device');
      return;
    }

    const DOE = DeviceOrientationEvent as unknown as DeviceOrientationEventiOS;
    if (typeof DOE.requestPermission === 'function') {
      try {
        const res = await DOE.requestPermission();
        if (res !== 'granted') {
          this.showToast('Motion sensor permission denied');
          return;
        }
      } catch {
        this.showToast('Motion sensor request blocked');
        return;
      }
    }

    this.gyroEnabled = true;
    btn.classList.add('active');
    btn.textContent = 'Tilt Currents Active · Tap to Stop';
    this.showToast('Tilt your phone to slosh the ocean currents');
    window.addEventListener('deviceorientation', this.handleDeviceOrientation);
  }

  private handleDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (!this.gyroEnabled) return;
    const gamma = e.gamma ?? 0; // left-right tilt (-90..90)
    const beta = (e.beta ?? 45) - 42; // forward-back around natural holding angle
    const tx = clamp(gamma / 36, -1, 1);
    const ty = clamp(beta / 36, -1, 1);
    this.eco.setTiltGravity(tx, ty);
  };

  private enterPilotMode(organismId: number): void {
    const org = this.eco.getOrganismById(organismId);
    if (!org) return;
    this.eco.pilot.organismId = organismId;
    this.eco.pilot.steer = 0;
    this.eco.pilot.thrust = 0.45;
    this.eco.pilot.targetAngle = null;
    this.camera.focusOn(org.x, org.y, Math.max(this.camera.targetZoom, 2.25));
    document.getElementById('pilot-hud')?.classList.add('visible');
    document.getElementById('pilot-hud-label')!.textContent = `PILOTING ${org.speciesName.toUpperCase()} · Drag/WASD`;
    this.syncPilotButton();
    // On narrow mobile screens, fold drawer so full ocean is playable while piloting
    if (window.innerWidth <= 680) {
      document.getElementById('microscope-drawer')?.classList.remove('open');
      this.microscopeOpen = false;
    }
    this.haptic(20);
    this.showToast(`Piloting ${org.speciesName} — drag or WASD to swim, Space to sing!`);
  }

  private exitPilotMode(): void {
    if (this.eco.pilot.organismId === null) return;
    this.eco.pilot.organismId = null;
    this.eco.pilot.steer = 0;
    this.eco.pilot.thrust = 0;
    this.eco.pilot.targetAngle = null;
    document.getElementById('pilot-hud')?.classList.remove('visible');
    this.syncPilotButton();
  }

  private syncPilotButton(): void {
    const btn = document.getElementById('btn-pilot-org');
    if (!btn) return;
    const isPiloted =
      this.selectedOrganismId !== null &&
      this.eco.pilot.organismId === this.selectedOrganismId;
    btn.classList.toggle('active', isPiloted);
    btn.textContent = isPiloted ? 'Exit Pilot Mode' : 'Pilot Organism';
  }

  private bindCanvasInteraction(): void {
    const canvas = this.ecoCanvas;

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // Two-finger pinch-to-zoom & pan on touch screens
      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.lastPinchDist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        this.lastPinchCenter = {
          x: (pts[0]!.x + pts[1]!.x) * 0.5,
          y: (pts[0]!.y + pts[1]!.y) * 0.5,
        };
        this.pointerDown = false;
        return;
      }

      this.pointerDown = true;
      this.pointerButton = e.button;
      this.lastScreenX = e.clientX;
      this.lastScreenY = e.clientY;
      this.dragDistance = 0;

      if (this.audioOpen) this.setAudioOpen(false);

      if (e.button === 1 || this.spaceHeld) {
        this.isPanning = true;
        canvas.classList.add('panning');
        return;
      }

      // If in Pilot Mode, pointer guides the piloted organism directly!
      if (this.eco.pilot.organismId !== null) {
        const org = this.eco.getOrganismById(this.eco.pilot.organismId);
        if (org) {
          const world = this.camera.screenToWorld(e.clientX, e.clientY);
          this.eco.pilot.targetAngle = Math.atan2(world.y - org.y, world.x - org.x);
          this.eco.pilot.thrust = 1.0;
          return;
        }
      }

      const world = this.camera.screenToWorld(e.clientX, e.clientY);
      if (this.activeTool === 'lure') {
        this.eco.addLure(world.x, world.y, 178 + Math.random() * 28);
        this.sound.playDroplet(world.x / this.eco.worldWidth, 0.82);
        this.haptic(14);
        this.showToast('Bioluminescent lure deployed');
      } else if (this.activeTool === 'shockwave') {
        this.eco.triggerShockwave(world.x, world.y);
        this.sound.playShockwave(world.x / this.eco.worldWidth);
        this.haptic(28);
      } else if (this.activeTool === 'seed') {
        const arch = (['grazer', 'swimmer', 'predator', 'signaler'] as const)[
          Math.floor(Math.random() * 4)
        ]!;
        const g = createArchetypeGenome(this.eco.rng, arch);
        const org = this.eco.releaseCustomOrganism(g, world.x, world.y);
        this.sound.playDroplet(world.x / this.eco.worldWidth, 0.52);
        this.haptic(12);
        this.showToast(`Seeded ${org.speciesName} (${arch})`);
      } else if (this.activeTool === 'leviathan') {
        const lev = this.eco.summonLeviathan(world.x, world.y);
        this.haptic(34);
        this.showToast(`Summoned Abyssal Leviathan ${lev.speciesName}`);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // Two-finger pinch-to-zoom & smooth two-finger pan
      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        const center = {
          x: (pts[0]!.x + pts[1]!.x) * 0.5,
          y: (pts[0]!.y + pts[1]!.y) * 0.5,
        };
        if (this.lastPinchDist && this.lastPinchCenter && dist > 12) {
          this.selectedOrganismId = null;
          this.exitPilotMode();
          const factor = clamp(dist / this.lastPinchDist, 0.82, 1.22);
          this.camera.zoomAtScreenPoint(center.x, center.y, factor);
          this.camera.panByScreenDelta(
            center.x - this.lastPinchCenter.x,
            center.y - this.lastPinchCenter.y
          );
        }
        this.lastPinchDist = dist;
        this.lastPinchCenter = center;
        return;
      }

      if (!this.pointerDown) return;
      const dx = e.clientX - this.lastScreenX;
      const dy = e.clientY - this.lastScreenY;
      this.dragDistance += Math.hypot(dx, dy);
      this.lastScreenX = e.clientX;
      this.lastScreenY = e.clientY;

      if (this.isPanning) {
        this.selectedOrganismId = null;
        this.exitPilotMode();
        this.camera.panByScreenDelta(dx, dy);
        return;
      }

      // Pilot drag steering toward finger/cursor
      if (this.eco.pilot.organismId !== null) {
        const org = this.eco.getOrganismById(this.eco.pilot.organismId);
        if (org) {
          const world = this.camera.screenToWorld(e.clientX, e.clientY);
          this.eco.pilot.targetAngle = Math.atan2(world.y - org.y, world.x - org.x);
          this.eco.pilot.thrust = 1.0;
          return;
        }
      }

      const world = this.camera.screenToWorld(e.clientX, e.clientY);
      const scale = this.camera.getScale();

      if (this.activeTool === 'stir') {
        this.eco.stirCurrent(world.x, world.y, dx / scale, dy / scale);
      } else if (this.activeTool === 'nutrient') {
        this.eco.scatterNutrients(world.x, world.y);
        if (performance.now() - this.lastBrushAudioTime > 260) {
          this.lastBrushAudioTime = performance.now();
          this.sound.playDroplet(world.x / this.eco.worldWidth, 0.35 + Math.random() * 0.5);
        }
      } else if (this.activeTool === 'thermal') {
        const warm = !(e.altKey || this.pointerButton === 2);
        this.eco.applyThermalBrush(world.x, world.y, warm);
      }
    });

    const endPointer = (e: PointerEvent) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size < 2) {
        this.lastPinchDist = null;
        this.lastPinchCenter = null;
      }

      if (!this.pointerDown) return;
      this.pointerDown = false;

      if (this.eco.pilot.organismId !== null) {
        this.eco.pilot.targetAngle = null;
        this.eco.pilot.thrust = 0.35;
        if (this.dragDistance < 8) {
          this.eco.pilot.singRequested = true;
        }
        return;
      }

      if (this.isPanning) {
        this.isPanning = false;
        canvas.classList.remove('panning');
        return;
      }

      const world = this.camera.screenToWorld(e.clientX, e.clientY);

      if (
        this.dragDistance < 8 &&
        this.activeTool !== 'lure' &&
        this.activeTool !== 'shockwave' &&
        this.activeTool !== 'seed' &&
        this.activeTool !== 'leviathan'
      ) {
        const hit = this.eco.findOrganismNear(world.x, world.y, 42 / Math.max(1, this.camera.zoom * 0.7));
        if (hit) {
          this.haptic(12);
          this.selectOrganism(hit, true);
        } else if (this.activeTool === 'nutrient') {
          this.eco.scatterNutrients(world.x, world.y);
          this.sound.playDroplet(world.x / this.eco.worldWidth, 0.65);
        } else if (this.activeTool === 'thermal') {
          const warm = !(e.altKey || this.pointerButton === 2);
          this.eco.applyThermalBrush(world.x, world.y, warm);
          this.showToast(warm ? 'Warm thermal plume released' : 'Cold abyssal eddy released');
        }
      }
    };

    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.camera.zoomAtScreenPoint(e.clientX, e.clientY, factor);
      },
      { passive: false }
    );
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT')) {
        return;
      }

      const k = e.key.toLowerCase();
      this.heldKeys.add(k);

      // Pilot Mode keyboard steering & singing
      if (this.eco.pilot.organismId !== null) {
        if (e.code === 'Space') {
          e.preventDefault();
          this.eco.pilot.singRequested = true;
          return;
        }
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
          e.preventDefault();
          return;
        }
      }

      if (e.code === 'Space') {
        this.spaceHeld = true;
        this.ecoCanvas.classList.add('panning');
        return;
      }

      if (k === '1') this.setTool('stir');
      else if (k === '2') this.setTool('nutrient');
      else if (k === '3') this.setTool('thermal');
      else if (k === '4') this.setTool('lure');
      else if (k === '5') this.setTool('shockwave');
      else if (k === '6') this.setTool('seed');
      else if (k === '7') this.setTool('leviathan');
      else if (k === '0') {
        this.exitPilotMode();
        this.releaseMicroscope(false);
        this.camera.resetView();
      } else if (k === 'p') {
        this.setSpeed(this.simSpeed === 0 ? 1 : 0);
      } else if (k === 'e') {
        this.setEvolutionOpen(!this.evolutionOpen);
      } else if (k === 'g') {
        this.geneLab.toggle();
      } else if (k === 'a') {
        this.setAudioOpen(!this.audioOpen);
      } else if (k === 'm') {
        this.sound.setMuted(!this.sound.isMuted());
        this.showToast(this.sound.isMuted() ? 'Audio muted' : 'Audio unmuted');
      } else if (k === 'h') {
        this.setCinematicMode(!this.cinematicMode);
      } else if (k === 'escape') {
        if (this.eco.pilot.organismId !== null) this.exitPilotMode();
        else if (this.cinematicMode) this.setCinematicMode(false);
        else if (this.geneLab.getIsOpen()) this.geneLab.close();
        else if (this.audioOpen) this.setAudioOpen(false);
        else if (this.microscopeOpen) this.releaseMicroscope();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.heldKeys.delete(e.key.toLowerCase());
      if (e.code === 'Space') {
        this.spaceHeld = false;
        if (!this.isPanning) this.ecoCanvas.classList.remove('panning');
      }
    });
  }

  private updateKeyboardPilot(): void {
    if (this.eco.pilot.organismId === null || this.eco.pilot.targetAngle !== null) return;
    const left = this.heldKeys.has('a') || this.heldKeys.has('arrowleft');
    const right = this.heldKeys.has('d') || this.heldKeys.has('arrowright');
    const up = this.heldKeys.has('w') || this.heldKeys.has('arrowup');
    const down = this.heldKeys.has('s') || this.heldKeys.has('arrowdown');
    this.eco.pilot.steer = (right ? 1 : 0) - (left ? 1 : 0);
    this.eco.pilot.thrust = up ? 1.0 : down ? 0.05 : 0.42;
  }

  private switchBiome(biomeId: BiomeId): void {
    this.exitPilotMode();
    this.releaseMicroscope(false);
    this.camera.resetView();
    this.fluidRenderer.clearFluid();
    this.eco.loadBiome(biomeId, Math.floor(Math.random() * 1e8) + 1);
    this.sound.setScale(this.eco.biome.defaultScale);
    const scaleSel = document.getElementById('audio-scale') as HTMLSelectElement;
    scaleSel.value = this.eco.biome.defaultScale;
    this.showToast(`Loaded biome: ${this.eco.biome.name}`);
  }

  private setTool(tool: ToolMode): void {
    this.activeTool = tool;
    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
  }

  private setSpeed(speed: number): void {
    this.simSpeed = speed;
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.speed) === speed);
    });
    if (speed === 15) {
      this.showToast('Time-Warp 15× — accelerating evolution');
    }
  }

  private setEvolutionOpen(open: boolean): void {
    this.evolutionOpen = open;
    document.getElementById('evolution-drawer')?.classList.toggle('open', open);
    document.getElementById('toggle-evolution')?.classList.toggle('active', open);
    if (open) {
      this.refreshEvolutionUI();
    }
  }

  private setAudioOpen(open: boolean): void {
    this.audioOpen = open;
    const pop = document.getElementById('audio-popover')!;
    pop.classList.toggle('open', open);
    pop.setAttribute('aria-hidden', open ? 'false' : 'true');
    document.getElementById('toggle-audio')?.classList.toggle('active', open);
  }

  private setCinematicMode(enabled: boolean): void {
    this.cinematicMode = enabled;
    document.body.classList.toggle('cinematic-mode', enabled);
  }

  private selectOrganism(org: Organism, zoomIn = true): void {
    this.selectedOrganismId = org.id;
    this.microscopeOpen = true;
    this.setAudioOpen(false);
    document.getElementById('microscope-drawer')?.classList.add('open');
    document.getElementById('micro-empty')?.classList.add('hidden');
    document.getElementById('micro-content')?.classList.remove('hidden');
    if (zoomIn) {
      this.camera.focusOn(org.x, org.y, Math.max(this.camera.targetZoom, 2.05));
    }
    this.syncSoloButton();
    this.syncPilotButton();
    this.refreshMicroscopeUI(org);
  }

  private releaseMicroscope(resetZoom = true): void {
    this.exitPilotMode();
    this.selectedOrganismId = null;
    this.microscopeOpen = false;
    this.sound.setSoloOrganism(null);
    document.getElementById('microscope-drawer')?.classList.remove('open');
    this.syncSoloButton();
    this.syncPilotButton();
    if (resetZoom && this.camera.targetZoom > 1.35) {
      this.camera.resetView();
    }
  }

  private syncSoloButton(): void {
    const btn = document.getElementById('btn-solo-voice');
    if (!btn) return;
    const isSolo =
      this.selectedOrganismId !== null &&
      this.sound.getSoloOrganismId() === this.selectedOrganismId;
    btn.classList.toggle('active', isSolo);
    btn.textContent = isSolo ? 'Solo Active · Click to Restore' : 'Solo Musical Voice';
  }

  private getSelectedOrganism(): Organism | undefined {
    if (this.selectedOrganismId === null) return undefined;
    return this.eco.getOrganismById(this.selectedOrganismId);
  }

  private showToast(msg: string): void {
    const el = document.getElementById('toast-banner');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('visible');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      el.classList.remove('visible');
    }, 2400);
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.setViewport(w, h);
    this.fluidRenderer.resize(w, h);
    this.overlayRenderer.resize(w, h);
  }

  private loop(nowTs: number): void {
    const rawDt = Math.min(Math.max((nowTs - this.lastFrameTs) / 1000, 0.004), 0.05);
    this.lastFrameTs = nowTs;
    this.renderTime += rawDt;
    this.frameCounter++;

    const instFps = 1 / rawDt;
    this.fpsSmooth = this.fpsSmooth * 0.92 + instFps * 0.08;

    this.updateKeyboardPilot();

    // 1. Advance artificial life simulation (1×, 4×, or 15× Time-Warp)
    if (this.simSpeed > 0) {
      const steps = this.simSpeed;
      const stepDt = 1 / 48;
      const stepStart = performance.now();
      for (let s = 0; s < steps; s++) {
        const isLast = s === steps - 1 || (s > 0 && performance.now() - stepStart > 24);
        this.eco.step(stepDt, isLast);
        if (isLast) break;
      }
    }

    // 2. Smoothly follow Microscope / Piloted target
    const selectedOrg = this.getSelectedOrganism();
    if (this.selectedOrganismId !== null && !selectedOrg) {
      this.exitPilotMode();
      this.sound.setSoloOrganism(null);
      this.syncSoloButton();
      document.getElementById('micro-species')!.textContent = 'Specimen Deceased';
      this.selectedOrganismId = null;
    } else if (selectedOrg) {
      this.camera.focusOn(selectedOrg.x, selectedOrg.y);
    }

    this.camera.update(rawDt);

    // 3. Render WebGL2 GPU Navier-Stokes Fluid, Caustics & Bloom
    const bounds = this.camera.getNormalizedBounds();
    this.fluidRenderer.stepAndRender(
      this.eco.fluid,
      this.eco.biome,
      this.simSpeed === 0 ? 0.002 : rawDt,
      this.renderTime,
      bounds.minX,
      bounds.minY,
      bounds.sizeX,
      bounds.sizeY
    );

    // 4. Render High-DPI Articulated Organisms, Seafloor Flora, Marine Snow & Overlays
    this.overlayRenderer.render(
      this.eco,
      this.camera,
      this.selectedOrganismId,
      this.renderTime,
      this.simSpeed === 0 ? 0 : rawDt,
      !this.fluidRenderer.isWebGL2
    );

    // 4b. Push composited frame if recording video clip
    if (this.recorder.isRecording()) {
      this.recorder.pushFrame(this.fluidCanvas, this.ecoCanvas);
    }

    // 5. Update Procedural Web Audio Soundscape
    let avgGlow = 0;
    for (let i = 0; i < this.eco.organisms.length; i++) {
      avgGlow += this.eco.organisms[i]!.glow;
    }
    avgGlow = this.eco.organisms.length > 0 ? avgGlow / this.eco.organisms.length : 0;
    this.sound.updateAmbience(this.eco.fluid.totalKineticEnergy, avgGlow, this.camera.zoom);
    this.sound.processEvents(this.eco.audioEvents);

    // 6. Render Gene Lab Live Petri Dish when open
    if (this.geneLab.getIsOpen()) {
      this.geneLab.renderPreview(rawDt);
    }

    // 7. Refresh live visualizers & telemetry
    if (this.microscopeOpen && selectedOrg && this.frameCounter % 2 === 0) {
      drawNeuralNetwork(this.neuralCanvas, selectedOrg);
    }
    if (this.audioOpen && this.frameCounter % 2 === 0) {
      this.drawAudioVisualizer();
    }
    if (this.frameCounter % 12 === 0) {
      this.refreshTopTelemetry();
      if (this.microscopeOpen && selectedOrg) {
        this.refreshMicroscopeUI(selectedOrg);
      }
      if (this.evolutionOpen) {
        this.refreshEvolutionUI();
      }
    }

    requestAnimationFrame((ts) => this.loop(ts));
  }

  private refreshTopTelemetry(): void {
    document.getElementById('stat-pop')!.textContent = String(this.eco.organisms.length);
    document.getElementById('stat-species')!.textContent = String(this.eco.getActiveSpeciesCount());
    document.getElementById('stat-gen')!.textContent = String(this.eco.maxGeneration);
    document.getElementById('stat-fps')!.textContent = String(Math.round(this.fpsSmooth));
  }

  private refreshMicroscopeUI(org: Organism): void {
    const g = org.genome;
    document.getElementById('micro-species')!.textContent = org.speciesName;
    document.getElementById('micro-diet-badge')!.textContent = org.isLeviathan
      ? 'LEVIATHAN'
      : getDietArchetype(g.diet).toUpperCase();
    document.getElementById('micro-gen-badge')!.textContent = `GEN ${org.generation}`;
    document.getElementById('micro-voice-badge')!.textContent = VOICE_NAMES[g.musicalVoice].toUpperCase();
    document.getElementById('micro-id-meta')!.textContent = `#${org.id}`;

    const energyPct = clamp((org.energy / org.maxEnergy) * 100, 0, 100);
    const bar = document.getElementById('micro-energy-bar')!;
    bar.style.width = `${energyPct.toFixed(0)}%`;
    bar.style.background = energyPct > 35 ? hslCss(g.hue, 0.85, 0.62) : '#ee826c';
    document.getElementById('micro-energy-val')!.textContent = `${Math.round(energyPct)}%`;
    document.getElementById('micro-age-val')!.textContent = `${Math.round(org.age)}s`;
    document.getElementById('micro-offspring-val')!.textContent = String(org.offspringCount);
    document.getElementById('micro-glow-val')!.textContent = `${Math.round(org.glow * 100)}%`;

    const traitsEl = document.getElementById('micro-traits')!;
    const traits = [
      { label: 'Body Scale', pct: ((g.bodySize - 0.65) / 2.4) * 100, val: `${g.bodySize.toFixed(2)}×` },
      { label: 'Fin Drive', pct: ((g.finLength - 0.35) / 1.55) * 100, val: `${Math.round(((g.finLength - 0.35) / 1.55) * 100)}%` },
      { label: 'Vision', pct: ((g.sensorRange - 75) / 185) * 100, val: `${Math.round(g.sensorRange)}u` },
      { label: 'Metabolism', pct: ((g.metabolism - 0.55) / 0.9) * 100, val: `${g.metabolism.toFixed(2)}×` },
      { label: 'Predation', pct: g.diet * 100, val: `${Math.round(g.diet * 100)}%` },
    ];
    const fillCol = hslCss(g.hue, 0.85, 0.62, 0.88);
    traitsEl.innerHTML = traits
      .map(
        (t) => `
      <div class="trait-row">
        <span class="trait-label">${t.label}</span>
        <div class="trait-track"><span class="trait-fill" style="width:${clamp(t.pct, 4, 100).toFixed(0)}%; background:${fillCol}"></span></div>
        <span class="trait-val">${t.val}</span>
      </div>`
      )
      .join('');
  }

  private refreshEvolutionUI(): void {
    drawPhylogenyTree(this.phylogenyCanvas, this.eco);
    drawPopulationChart(this.populationCanvas, this.eco);
    drawTraitDriftChart(this.driftCanvas, this.eco);

    const active = this.eco.getActiveSpeciesCount();
    document.getElementById('clade-summary-pill')!.textContent = `${active} active · ${this.eco.clades.size} total`;
    document.getElementById('nutrient-meta')!.textContent = `Nutrient ${Math.round(
      clamp(this.eco.fluid.averageNutrient * 100, 0, 100)
    )}%`;
    document.getElementById('sync-meta')!.textContent = `SYNC ${Math.round(this.eco.choirSynchrony * 100)}%`;

    const notesEl = document.getElementById('field-notes-list')!;
    notesEl.innerHTML = this.eco.fieldNotes
      .slice(0, 14)
      .map((n) => {
        const mins = Math.floor(n.time / 60);
        const secs = Math.floor(n.time % 60)
          .toString()
          .padStart(2, '0');
        return `<li class="field-note-item" style="--note-accent:${hslCss(n.hue, 0.88, 0.64)}">
          <span class="field-note-time">T+${mins}:${secs} · ${n.category.toUpperCase()}</span>
          ${n.text}
        </li>`;
      })
      .join('');
  }

  /** Dual-mode glowing FFT Spectrum Bars + Oscilloscope Waveform visualizer. */
  private drawAudioVisualizer(): void {
    const canvas = this.audioWaveCanvas;
    const width = 248;
    const height = 46;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const spec = this.sound.getSpectrum();
    if (spec) {
      const bars = 36;
      const barW = width / bars;
      for (let i = 0; i < bars; i++) {
        const val = spec[Math.floor((i / bars) * (spec.length * 0.65))]! / 255;
        const barH = Math.max(2, val * height * 0.88);
        ctx.fillStyle = `rgba(92, 225, 230, ${(0.12 + val * 0.42).toFixed(3)})`;
        ctx.fillRect(i * barW + 1, height - barH, Math.max(2, barW - 2), barH);
      }
    }

    const wave = this.sound.getWaveform();
    ctx.strokeStyle = wave ? 'rgba(176, 246, 252, 0.88)' : 'rgba(130, 175, 195, 0.25)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    if (!wave) {
      ctx.moveTo(0, height * 0.5);
      ctx.lineTo(width, height * 0.5);
    } else {
      for (let i = 0; i < wave.length; i++) {
        const x = (i / (wave.length - 1)) * width;
        const y = ((wave[i]! - 128) / 128) * (height * 0.38) + height * 0.5;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new AbyssalApp();
});

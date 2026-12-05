import { MicReactor } from './audio/micReactive';
import { AbyssalSoundscape } from './audio/soundscape';
import { ViewportCamera } from './render/camera';
import { Bathyscaphe3DRenderer } from './render/dive3DRenderer';
import { FluidWebGLRenderer } from './render/fluidWebGL';
import { EcosystemOverlayRenderer } from './render/organismRenderer';
import { BIOME_PRESETS, BiomeId, ScaleName } from './sim/biomes';
import { Ecosystem, OceanEventKind, Organism } from './sim/ecosystem';
import { createArchetypeGenome, getDietArchetype, VOICE_NAMES } from './sim/genome';
import { clamp, hslCss } from './sim/math';
import { CinematicOverture } from './ui/cinematicOverture';
import { EvolutionChamberController } from './ui/evolutionLabUI';
import { FieldGuideController } from './ui/fieldGuide';
import { GeneLabController } from './ui/geneLab';
import { drawNeuralNetwork, performBrainSurgeryClick } from './ui/neuralCanvas';
import { drawPhylogenyTree, drawPopulationChart, drawTraitDriftChart } from './ui/phylogenyCanvas';
import { AbyssalRecorder } from './ui/recorder';

type ToolMode =
  | 'stir'
  | 'nutrient'
  | 'thermal'
  | 'lure'
  | 'shockwave'
  | 'seed'
  | 'leviathan'
  | 'gate'
  | 'turbine';

interface DeviceOrientationEventiOS extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

class AbyssalApp {
  private readonly eco: Ecosystem;
  private readonly camera: ViewportCamera;
  private readonly fluidRenderer: FluidWebGLRenderer;
  private readonly overlayRenderer: EcosystemOverlayRenderer;
  private readonly dive3D: Bathyscaphe3DRenderer;
  private readonly sound: AbyssalSoundscape;
  private readonly mic: MicReactor;
  private readonly geneLab: GeneLabController;
  private readonly fieldGuide: FieldGuideController;
  private readonly overture: CinematicOverture;
  private readonly recorder: AbyssalRecorder;

  private readonly fluidCanvas: HTMLCanvasElement;
  private readonly ecoCanvas: HTMLCanvasElement;
  private readonly ecoCtx: CanvasRenderingContext2D;
  private readonly neuralCanvas: HTMLCanvasElement;
  private readonly phylogenyCanvas: HTMLCanvasElement;
  private readonly populationCanvas: HTMLCanvasElement;
  private readonly driftCanvas: HTMLCanvasElement;
  private readonly audioWaveCanvas: HTMLCanvasElement;

  private activeTool: ToolMode = 'stir';
  private simSpeed = 1;
  private selectedOrganismId: number | null = null;
  private spotlightOrganismId: number | null = null;
  private dive3DActive = false;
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
  private gestureWasPinch = false;
  private isPanning = false;
  private spaceHeld = false;
  private pointerButton = 0;
  private downScreenX = 0;
  private downScreenY = 0;
  private lastScreenX = 0;
  private lastScreenY = 0;
  private dragDistance = 0;
  private lastBrushAudioTime = 0;

  private heldKeys = new Set<string>();
  private lastFrameTs = performance.now();
  private renderTime = 0;
  private fpsSmooth = 60;
  private frameCounter = 0;
  private toastTimer: number | null = null;

  constructor() {
    this.fluidCanvas = document.getElementById('fluid-canvas') as HTMLCanvasElement;
    this.ecoCanvas = document.getElementById('ecosystem-canvas') as HTMLCanvasElement;
    this.ecoCtx = this.ecoCanvas.getContext('2d')!;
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
    this.dive3D = new Bathyscaphe3DRenderer();
    this.sound = new AbyssalSoundscape();
    this.sound.setScale(this.eco.biome.defaultScale);
    this.mic = new MicReactor();
    this.recorder = new AbyssalRecorder();

    this.fieldGuide = new FieldGuideController({
      onReplayFilm: () => {
        void this.launchOverture(false);
      },
      onRecordTrailer: () => {
        void this.launchOverture(true);
      },
      onClearConductor: () => {
        this.eco.clearConductorNodes();
        this.showToast('Cleared all Harmonic Gates & Vortex Turbines');
      },
      onDiscoveryCompleted: (title, count, total) => {
        this.showToast(`✦ Discovery (${count}/${total}): ${title}`);
      },
    });

    this.overture = new CinematicOverture(this.eco, this.camera, this.sound, {
      onSetDive3D: (enabled) => this.setDive3D(enabled, true),
      onSelectSpotlight: (id) => {
        this.spotlightOrganismId = id;
      },
      onComplete: (wasRecording) => {
        if (wasRecording && this.recorder.isRecording()) {
          this.recorder.stopRecording();
          const recBtn = document.getElementById('btn-record-clip');
          if (recBtn) {
            recBtn.classList.remove('recording');
            recBtn.textContent = '● Record Clip';
          }
          this.showToast('Trailer clip saved! The living ocean is yours.');
        } else {
          this.showToast('Welcome to Abyssal Choir · Stir the water or tap any creature');
        }
      },
    });

    this.geneLab = new GeneLabController(this.eco, {
      onRelease: (genome, count, label) => {
        this.releaseSpecimenToBasin(genome, count, label);
      },
      onStatusMessage: (msg) => this.showToast(msg),
    });

    new EvolutionChamberController({
      onReleaseChampion: (genome, count, label) => {
        this.releaseSpecimenToBasin(genome, count, label);
        this.fieldGuide.markDiscovered('titan');
        this.geneLab.close();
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
        gateCount: this.eco.gates.length,
        turbineCount: this.eco.turbines.length,
        dive3DActive: this.dive3DActive,
        overtureActive: this.overture.isActive(),
        expeditionDone: this.fieldGuide.getCompletedCount(),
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
      jumpOvertureTo: (seconds: number) => {
        if (this.overture.isActive()) {
          this.overture.update(seconds);
        }
      },
    };

    requestAnimationFrame((ts) => this.loop(ts));
  }

  private releaseSpecimenToBasin(genome: Organism['genome'], count: number, label: string): void {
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
  }

  private async launchOverture(recordTrailer: boolean): Promise<void> {
    document.getElementById('onboarding-veil')?.classList.add('dismissed');
    this.releaseMicroscope(false);
    this.setEvolutionOpen(false);
    this.setAudioOpen(false);
    this.geneLab.close();
    this.fieldGuide.closeGuide();

    await this.sound.enable();
    const voiceCheck = document.getElementById('opt-voice-narration') as HTMLInputElement | null;
    const voice = Boolean(voiceCheck?.checked);

    let recStarted = false;
    if (recordTrailer) {
      recStarted = this.recorder.startRecording(
        this.fluidCanvas,
        this.ecoCanvas,
        this.sound.getAudioStream()
      );
      if (recStarted) {
        const recBtn = document.getElementById('btn-record-clip');
        if (recBtn) {
          recBtn.classList.add('recording');
          recBtn.textContent = '■ Recording Trailer';
        }
      }
    }

    this.overture.start({ voiceNarration: voice, recordingTrailer: recStarted });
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
          this.showToast('Audio synthesizer online · Stir the currents or tap ? Guide');
        }
      }
    };

    document.getElementById('btn-watch-overture')?.addEventListener('click', () => {
      void this.launchOverture(false);
    });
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
          this.fieldGuide.markDiscovered('titan');
          this.showToast('Abyssal Leviathan ascended from the trench');
        }
      });
    });

    document.getElementById('toggle-dive3d')?.addEventListener('click', () => {
      this.setDive3D(!this.dive3DActive);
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
      this.dive3D.resetCamera();
      this.showToast('Camera reset to full basin');
    });

    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setTool(btn.dataset.tool as ToolMode, true);
      });
    });

    // Live Brain Surgery: direct click/tap on neurons & synapses!
    this.neuralCanvas.addEventListener('click', (e) => {
      const org = this.getSelectedOrganism();
      if (!org) return;
      const result = performBrainSurgeryClick(this.neuralCanvas, org, e.clientX, e.clientY);
      if (result) {
        document.getElementById('surgery-readout')!.textContent = result.label;
        this.sound.playDroplet(0.5, result.newValue >= 0 ? 0.8 : 0.3);
        this.haptic(14);
        this.fieldGuide.markDiscovered('surgery');
        drawNeuralNetwork(this.neuralCanvas, org);
      }
    });

    document.getElementById('btn-reinforce-brain')?.addEventListener('click', () => {
      if (this.selectedOrganismId === null) return;
      if (this.eco.reinforceOrganismBrain(this.selectedOrganismId)) {
        document.getElementById('surgery-readout')!.textContent =
          '✦ Hebbian reinforcement applied — active pathways strengthened!';
        this.haptic(16);
        this.fieldGuide.markDiscovered('surgery');
        this.showToast('Reinforced active neural pathways & fed treat');
      }
    });

    document.getElementById('btn-mutate-brain')?.addEventListener('click', () => {
      if (this.selectedOrganismId === null) return;
      if (this.eco.mutateOrganismBrain(this.selectedOrganismId)) {
        document.getElementById('surgery-readout')!.textContent =
          '⚡ Synaptic weights mutated live — observe behavioral shift.';
        this.sound.playDroplet(0.5, 0.45);
        this.haptic(16);
        this.fieldGuide.markDiscovered('surgery');
        this.showToast('Mutated organism neural network live');
      }
    });

    // Microscope actions
    document.getElementById('btn-pilot-org')?.addEventListener('click', () => {
      if (this.selectedOrganismId === null) return;
      if (this.eco.pilot.organismId === this.selectedOrganismId) {
        this.exitPilotMode();
      } else {
        this.enterPilotMode(this.selectedOrganismId);
      }
    });

    document.getElementById('btn-pilot-bite')?.addEventListener('click', () => {
      if (this.eco.pilot.organismId !== null) {
        this.eco.pilot.lungeRequested = true;
        this.haptic(20);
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

    // Audio, Mic Reactivity & Studio controls
    const scaleSel = document.getElementById('audio-scale') as HTMLSelectElement;
    const volSlider = document.getElementById('audio-volume') as HTMLInputElement;
    const balSlider = document.getElementById('audio-balance') as HTMLInputElement;
    const quantCheck = document.getElementById('audio-quantize') as HTMLInputElement;
    const muteBtn = document.getElementById('btn-mute-audio')!;
    const micBtn = document.getElementById('btn-mic-reactive')!;
    const micMeter = document.getElementById('mic-meter')!;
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
      await this.toggleMute(false);
    });

    micBtn.addEventListener('click', async () => {
      if (this.mic.isActive()) {
        this.mic.disable();
        micBtn.classList.remove('active');
        micBtn.textContent = '🎙 Room-Music Reactive (Mic)';
        micMeter.classList.add('hidden');
        this.showToast('Room-music mic reactivity off');
      } else {
        const ok = await this.mic.enable();
        if (ok) {
          micBtn.classList.add('active');
          micBtn.textContent = '🎙 Listening to Room Music...';
          micMeter.classList.remove('hidden');
          this.showToast('Ocean now dancing to room music!');
        } else {
          this.showToast('Microphone unavailable or permission denied');
        }
      }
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

  private setDive3D(enabled: boolean, silent = false): void {
    this.dive3DActive = enabled;
    document.getElementById('toggle-dive3d')?.classList.toggle('active', enabled);
    if (!silent) {
      this.showToast(
        enabled
          ? '3D Bathyscaphe Dive active · Drag to orbit, tap creature to inspect'
          : 'Returned to 2D Navier-Stokes fluid slice'
      );
    }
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
    const gamma = e.gamma ?? 0;
    const beta = (e.beta ?? 45) - 42;
    const tx = clamp(gamma / 36, -1, 1);
    const ty = clamp(beta / 36, -1, 1);
    this.eco.setTiltGravity(tx, ty);
    if (this.dive3DActive) {
      this.dive3D.targetYaw = clamp(tx * 0.5, -0.75, 0.75);
      this.dive3D.targetPitch = clamp(-0.12 + ty * 0.25, -0.45, 0.3);
    }
  };

  private async toggleMute(showFeedback = true): Promise<void> {
    if (!this.sound.isInitialized()) {
      await this.sound.enable();
      this.sound.setMuted(false);
    } else {
      this.sound.setMuted(!this.sound.isMuted());
    }
    const muteBtn = document.getElementById('btn-mute-audio');
    if (muteBtn) {
      muteBtn.textContent = this.sound.isMuted() ? 'Unmute' : 'Mute';
      muteBtn.classList.toggle('active', this.sound.isMuted());
    }
    if (showFeedback) {
      this.showToast(this.sound.isMuted() ? 'Audio muted' : 'Audio unmuted');
    }
  }

  private refreshPilotHudLabel(org: Organism): void {
    const labelEl = document.getElementById('pilot-hud-label');
    if (!labelEl) return;
    const pct = Math.round(clamp((org.energy / org.maxEnergy) * 100, 0, 100));
    const meals = org.mealsEaten;
    labelEl.textContent = `${org.speciesName.toUpperCase()} · ${pct}% · ATE ${meals}`;
  }

  private enterPilotMode(organismId: number): void {
    const org = this.eco.getOrganismById(organismId);
    if (!org) return;
    if (this.dive3DActive) {
      this.setDive3D(false, true);
    }
    this.eco.pilot.organismId = organismId;
    this.eco.pilot.steer = 0;
    this.eco.pilot.thrust = 0.45;
    this.eco.pilot.targetAngle = null;
    this.eco.pilot.lungeRequested = false;
    this.eco.pilot.lungeTimer = 0;
    this.camera.focusOn(org.x, org.y, Math.max(this.camera.targetZoom, 2.25));
    document.getElementById('tool-hint-pill')?.classList.remove('visible');
    document.getElementById('pilot-hud')?.classList.add('visible');
    this.refreshPilotHudLabel(org);
    this.syncPilotButton();
    if (window.innerWidth <= 680) {
      document.getElementById('microscope-drawer')?.classList.remove('open');
      this.microscopeOpen = false;
    }
    this.haptic(20);
    this.fieldGuide.markDiscovered('pilot');
    this.showToast(`Piloting ${org.speciesName} — swim into smaller prey or tap Chomp (Shift/F) to eat!`);
  }

  private exitPilotMode(): void {
    if (this.eco.pilot.organismId === null) return;
    this.eco.pilot.organismId = null;
    this.eco.pilot.steer = 0;
    this.eco.pilot.thrust = 0;
    this.eco.pilot.targetAngle = null;
    this.eco.pilot.lungeRequested = false;
    this.eco.pilot.lungeTimer = 0;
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

    const resetPointers = () => {
      this.activePointers.clear();
      this.lastPinchDist = null;
      this.lastPinchCenter = null;
      this.pointerDown = false;
      this.gestureWasPinch = false;
      this.isPanning = false;
      canvas.classList.remove('panning');
    };

    window.addEventListener('blur', resetPointers);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) resetPointers();
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (this.overture.isActive()) return;

      // By W3C Pointer Events spec, isPrimary=true on pointerdown means it is the first
      // finger/mouse currently down. Evict any stale ghost pointer IDs left over from
      // interrupted mobile gestures so single-finger touch can NEVER lock up!
      if (e.isPrimary || e.pointerType === 'mouse') {
        this.activePointers.clear();
        this.gestureWasPinch = false;
      }

      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Some mobile browsers reject pointer capture on certain touch transitions
      }
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size >= 2) {
        const pts = Array.from(this.activePointers.values());
        this.lastPinchDist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        this.lastPinchCenter = {
          x: (pts[0]!.x + pts[1]!.x) * 0.5,
          y: (pts[0]!.y + pts[1]!.y) * 0.5,
        };
        this.pointerDown = false;
        this.gestureWasPinch = true;
        return;
      }

      this.pointerDown = true;
      this.gestureWasPinch = false;
      this.pointerButton = e.button;
      this.downScreenX = e.clientX;
      this.downScreenY = e.clientY;
      this.lastScreenX = e.clientX;
      this.lastScreenY = e.clientY;
      this.dragDistance = 0;

      if (this.audioOpen) this.setAudioOpen(false);

      if (this.dive3DActive) return;

      if (e.button === 1 || this.spaceHeld) {
        this.isPanning = true;
        canvas.classList.add('panning');
        return;
      }

      if (this.eco.pilot.organismId !== null) {
        const org = this.eco.getOrganismById(this.eco.pilot.organismId);
        if (org) {
          const world = this.camera.screenToWorld(e.clientX, e.clientY);
          this.eco.pilot.targetAngle = Math.atan2(world.y - org.y, world.x - org.x);
          this.eco.pilot.thrust = 1.0;
          return;
        }
      }

      // Continuous brushes also give immediate feedback right on touch/click
      const world = this.camera.screenToWorld(e.clientX, e.clientY);
      if (this.activeTool === 'nutrient') {
        this.eco.scatterNutrients(world.x, world.y);
      } else if (this.activeTool === 'thermal') {
        const warm = !(e.altKey || this.pointerButton === 2);
        this.eco.applyThermalBrush(world.x, world.y, warm);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (this.overture.isActive()) return;
      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (this.activePointers.size >= 2) {
        this.gestureWasPinch = true;
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        const center = {
          x: (pts[0]!.x + pts[1]!.x) * 0.5,
          y: (pts[0]!.y + pts[1]!.y) * 0.5,
        };
        if (this.lastPinchDist && this.lastPinchCenter && dist > 12) {
          if (this.dive3DActive) {
            this.dive3D.diveDepthOffset = clamp(
              this.dive3D.diveDepthOffset - (dist - this.lastPinchDist) * 0.004,
              -0.75,
              1.1
            );
          } else {
            this.selectedOrganismId = null;
            this.exitPilotMode();
            const factor = clamp(dist / this.lastPinchDist, 0.82, 1.22);
            this.camera.zoomAtScreenPoint(center.x, center.y, factor);
            this.camera.panByScreenDelta(
              center.x - this.lastPinchCenter.x,
              center.y - this.lastPinchCenter.y
            );
          }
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

      if (this.dive3DActive) {
        this.dive3D.lookByDelta(dx, dy);
        return;
      }

      if (this.isPanning) {
        this.selectedOrganismId = null;
        this.exitPilotMode();
        this.camera.panByScreenDelta(dx, dy);
        return;
      }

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
        if (this.dragDistance > 32) {
          this.fieldGuide.markDiscovered('stir');
        }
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
      const wasTracked = this.activePointers.delete(e.pointerId);
      if (this.activePointers.size < 2) {
        this.lastPinchDist = null;
        this.lastPinchCenter = null;
      }

      if (!wasTracked && !this.pointerDown) return;
      if (!this.pointerDown) {
        if (this.activePointers.size === 0) this.gestureWasPinch = false;
        return;
      }
      this.pointerDown = false;

      if (this.gestureWasPinch) {
        if (this.activePointers.size === 0) this.gestureWasPinch = false;
        return;
      }

      // Use net start->end displacement (immune to 120Hz touchscreen micro-jitter!)
      const netMove = Math.hypot(e.clientX - this.downScreenX, e.clientY - this.downScreenY);

      if (this.dive3DActive) {
        if (netMove < 22) {
          const hit3D = this.dive3D.pickOrganism(e.clientX, e.clientY);
          if (hit3D) {
            this.haptic(12);
            this.selectOrganism(hit3D, false);
          }
        }
        return;
      }

      if (this.eco.pilot.organismId !== null) {
        this.eco.pilot.targetAngle = null;
        this.eco.pilot.thrust = 0.35;
        if (netMove < 24) {
          // Quick tap in Pilot Mode lunges & chomps forward toward where you tapped!
          const org = this.eco.getOrganismById(this.eco.pilot.organismId);
          if (org) {
            const world = this.camera.screenToWorld(e.clientX, e.clientY);
            org.angle = Math.atan2(world.y - org.y, world.x - org.x);
          }
          this.eco.pilot.lungeRequested = true;
          this.haptic(18);
        }
        return;
      }

      if (this.isPanning) {
        this.isPanning = false;
        canvas.classList.remove('panning');
        return;
      }

      const world = this.camera.screenToWorld(e.clientX, e.clientY);

      // Single-tap world placement tools (generous net displacement tolerance so phone thumb taps always work!)
      if (netMove < 40) {
        if (this.activeTool === 'lure') {
          this.eco.addLure(world.x, world.y, 178 + Math.random() * 28);
          this.sound.playDroplet(world.x / this.eco.worldWidth, 0.82);
          this.haptic(14);
          this.showToast('Bioluminescent lure deployed');
          return;
        } else if (this.activeTool === 'shockwave') {
          this.eco.triggerShockwave(world.x, world.y);
          this.sound.playShockwave(world.x / this.eco.worldWidth);
          this.haptic(28);
          return;
        } else if (this.activeTool === 'seed') {
          const arch = (['grazer', 'swimmer', 'predator', 'signaler'] as const)[
            Math.floor(Math.random() * 4)
          ]!;
          const g = createArchetypeGenome(this.eco.rng, arch);
          const org = this.eco.releaseCustomOrganism(g, world.x, world.y);
          this.sound.playDroplet(world.x / this.eco.worldWidth, 0.52);
          this.haptic(12);
          this.showToast(`Seeded ${org.speciesName} (${arch})`);
          return;
        } else if (this.activeTool === 'leviathan') {
          const lev = this.eco.summonLeviathan(world.x, world.y);
          this.haptic(34);
          this.fieldGuide.markDiscovered('titan');
          this.showToast(`Summoned Abyssal Leviathan ${lev.speciesName}`);
          return;
        } else if (this.activeTool === 'gate') {
          const res = this.eco.toggleHarmonicGate(world.x, world.y);
          this.sound.playDroplet(world.x / this.eco.worldWidth, res.gate?.noteDegree ?? 0.5);
          this.haptic(16);
          if (res.action === 'added') {
            this.fieldGuide.markDiscovered('conduct');
            this.showToast('Harmonic Gate placed · Creatures swimming through will play chords');
          } else {
            this.showToast('Harmonic Gate removed');
          }
          return;
        } else if (this.activeTool === 'turbine') {
          const res = this.eco.toggleVortexTurbine(world.x, world.y);
          this.sound.playDroplet(world.x / this.eco.worldWidth, res.turbine.direction > 0 ? 0.68 : 0.35);
          this.haptic(16);
          this.fieldGuide.markDiscovered('conduct');
          this.showToast(
            res.action === 'added'
              ? `Vortex Turbine deployed (${res.turbine.direction > 0 ? 'Clockwise' : 'Counter-CW'})`
              : `Reversed Vortex Turbine (${res.turbine.direction > 0 ? 'Clockwise' : 'Counter-CW'})`
          );
          return;
        }
      }

      // Nutrients & Thermal always drop a cloud/plume on tap (never accidentally hijacked by Microscope!)
      if (netMove < 26) {
        if (this.activeTool === 'nutrient') {
          this.eco.scatterNutrients(world.x, world.y);
          this.sound.playDroplet(world.x / this.eco.worldWidth, 0.65);
          this.haptic(10);
          return;
        } else if (this.activeTool === 'thermal') {
          const warm = !(e.altKey || this.pointerButton === 2);
          this.eco.applyThermalBrush(world.x, world.y, warm);
          this.haptic(12);
          this.showToast(warm ? 'Warm thermal plume released' : 'Cold abyssal eddy released');
          return;
        } else if (this.activeTool === 'stir') {
          const hit = this.eco.findOrganismNear(
            world.x,
            world.y,
            46 / Math.max(1, this.camera.zoom * 0.7)
          );
          if (hit) {
            this.haptic(12);
            this.selectOrganism(hit, true);
          } else {
            // Subtle fluid ripple even on a single tap with Stir
            const a = Math.random() * Math.PI * 2;
            this.eco.stirCurrent(world.x, world.y, Math.cos(a) * 18, Math.sin(a) * 18);
          }
        }
      }
    };

    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('lostpointercapture', (e) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 0) {
        this.gestureWasPinch = false;
      }
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.overture.isActive()) return;
        e.preventDefault();
        if (this.dive3DActive) {
          this.dive3D.diveDepthOffset = clamp(
            this.dive3D.diveDepthOffset + (e.deltaY > 0 ? 0.14 : -0.14),
            -0.75,
            1.1
          );
          return;
        }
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

      if (this.overture.isActive()) {
        if (k === 'escape') this.overture.stop(true);
        return;
      }

      if (this.eco.pilot.organismId !== null) {
        if (e.code === 'Space') {
          e.preventDefault();
          this.eco.pilot.singRequested = true;
          return;
        }
        if (k === 'shift' || k === 'f') {
          e.preventDefault();
          this.eco.pilot.lungeRequested = true;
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

      if (k === '1') this.setTool('stir', true);
      else if (k === '2') this.setTool('nutrient', true);
      else if (k === '3') this.setTool('thermal', true);
      else if (k === '4') this.setTool('lure', true);
      else if (k === '5') this.setTool('shockwave', true);
      else if (k === '6') this.setTool('seed', true);
      else if (k === '7') this.setTool('leviathan', true);
      else if (k === '8') this.setTool('gate', true);
      else if (k === '9') this.setTool('turbine', true);
      else if (k === '0') {
        this.exitPilotMode();
        this.releaseMicroscope(false);
        this.camera.resetView();
        this.dive3D.resetCamera();
      } else if (k === 'v') {
        this.setDive3D(!this.dive3DActive);
      } else if (k === '?' || k === '/') {
        this.fieldGuide.toggleGuide();
      } else if (k === 'p') {
        this.setSpeed(this.simSpeed === 0 ? 1 : 0);
      } else if (k === 'e') {
        this.setEvolutionOpen(!this.evolutionOpen);
      } else if (k === 'g') {
        this.geneLab.toggle();
      } else if (k === 'a') {
        this.setAudioOpen(!this.audioOpen);
      } else if (k === 'm') {
        void this.toggleMute(true);
      } else if (k === 'h') {
        this.setCinematicMode(!this.cinematicMode);
      } else if (k === 'escape') {
        if (this.fieldGuide.isGuideOpen()) this.fieldGuide.closeGuide();
        else if (this.eco.pilot.organismId !== null) this.exitPilotMode();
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

  private setTool(tool: ToolMode, showHint = false): void {
    if (this.eco.pilot.organismId !== null) {
      this.exitPilotMode();
    }
    if (this.dive3DActive) {
      this.setDive3D(false, true);
    }
    this.activeTool = tool;
    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    if (showHint) {
      this.fieldGuide.showToolHint(tool);
    }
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
    document.getElementById('expedition-pill')?.classList.toggle('hidden', open);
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
    if (zoomIn && !this.dive3DActive) {
      this.camera.focusOn(org.x, org.y, Math.max(this.camera.targetZoom, 2.05));
    }
    this.syncSoloButton();
    this.syncPilotButton();
    this.refreshMicroscopeUI(org);
    this.fieldGuide.markDiscovered('inspect');
  }

  private releaseMicroscope(resetZoom = true): void {
    this.exitPilotMode();
    this.selectedOrganismId = null;
    this.microscopeOpen = false;
    this.sound.setSoloOrganism(null);
    document.getElementById('microscope-drawer')?.classList.remove('open');
    this.syncSoloButton();
    this.syncPilotButton();
    if (resetZoom && !this.dive3DActive && this.camera.targetZoom > 1.35) {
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
    }, 2600);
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

    // Optional Room-Music Mic Reactivity
    if (this.mic.isActive()) {
      const bands = this.mic.sample();
      this.eco.applyMicReaction(bands.bass, bands.mid, bands.treble);
      if (this.audioOpen && this.frameCounter % 2 === 0) {
        document.getElementById('mic-bass-bar')!.style.width = `${Math.round(bands.bass * 100)}%`;
        document.getElementById('mic-mid-bar')!.style.width = `${Math.round(bands.mid * 100)}%`;
        document.getElementById('mic-treble-bar')!.style.width = `${Math.round(bands.treble * 100)}%`;
      }
    }

    // Step Cinematic Overture choreography if active
    if (this.overture.isActive()) {
      this.overture.update(rawDt);
    }

    // 1. Advance artificial life simulation
    if (this.simSpeed > 0) {
      const steps = this.overture.isActive() ? 1 : this.simSpeed;
      const stepDt = 1 / 48;
      const stepStart = performance.now();
      for (let s = 0; s < steps; s++) {
        const isLast = s === steps - 1 || (s > 0 && performance.now() - stepStart > 24);
        this.eco.step(stepDt, isLast);
        if (isLast) break;
      }
    }

    // 2. Track selected organism if locked
    const selectedOrg = this.getSelectedOrganism();
    if (!this.overture.isActive()) {
      if (this.selectedOrganismId !== null && !selectedOrg) {
        this.exitPilotMode();
        this.sound.setSoloOrganism(null);
        this.syncSoloButton();
        document.getElementById('micro-species')!.textContent = 'Specimen Deceased';
        this.selectedOrganismId = null;
      } else if (selectedOrg && !this.dive3DActive) {
        this.camera.focusOn(selectedOrg.x, selectedOrg.y);
      }
    }

    this.camera.update(rawDt);

    const activeSelection = this.overture.isActive()
      ? this.spotlightOrganismId
      : this.selectedOrganismId;

    // 3. Render either 3D Bathyscaphe Dive OR 2D WebGL2 Navier-Stokes + Organism Overlay
    if (this.dive3DActive) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = this.ecoCanvas.width / dpr;
      const h = this.ecoCanvas.height / dpr;
      this.ecoCtx.save();
      this.ecoCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.dive3D.render(
        this.ecoCtx,
        this.eco,
        w,
        h,
        activeSelection,
        this.renderTime,
        this.simSpeed === 0 ? 0 : rawDt,
        this.overture.isActive()
      );
      this.ecoCtx.restore();
    } else {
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

      this.overlayRenderer.render(
        this.eco,
        this.camera,
        activeSelection,
        this.renderTime,
        this.simSpeed === 0 ? 0 : rawDt,
        !this.fluidRenderer.isWebGL2
      );
    }

    // 4. Push composited frame if recording video clip / trailer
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
    if (this.eco.pilot.organismId !== null && selectedOrg && this.frameCounter % 6 === 0) {
      this.refreshPilotHudLabel(selectedOrg);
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

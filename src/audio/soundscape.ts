import { ScaleName } from '../sim/biomes';
import { AudioTriggerEvent } from '../sim/ecosystem';
import { clamp } from '../sim/math';

const SCALES: Record<ScaleName, readonly number[]> = {
  lydian: [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 18, 19, 21, 23, 24],
  dorian: [0, 2, 3, 5, 7, 9, 10, 12, 14, 15, 17, 19, 21, 22, 24],
  pentatonic: [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26],
  wholetone: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22],
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * 100% Procedural Web Audio API Generative Soundscape for Abyssal Choir.
 * Zero external audio files — real FM chimes, Karplus-Strong plucked strings,
 * abyssal cello swells, harmonic bells, procedural convolution reverb,
 * stereo ping-pong delay, and fluid-reactive ocean ambience.
 */
export class AbyssalSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private choirGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaDest: MediaStreamAudioDestinationNode | null = null;

  private oceanFilter: BiquadFilterNode | null = null;
  private oceanGain: GainNode | null = null;
  private droneOscA: OscillatorNode | null = null;
  private droneOscB: OscillatorNode | null = null;
  private droneGain: GainNode | null = null;

  private enabled = false;
  private muted = false;
  private volume = 0.72;
  private choirBalance = 0.78;
  private scale: ScaleName = 'lydian';
  private rootMidi = 50; // D3
  private chordOffset = 0;
  private chordIndex = 0;
  private lastChordShift = 0;
  private quantize = true;
  private soloOrganismId: number | null = null;

  private activeVoices = 0;
  private readonly maxVoices = 14;
  private lastNoteTime = 0;
  private waveformData = new Uint8Array(128);
  private spectrumData = new Uint8Array(128);

  public isEnabled(): boolean {
    return this.enabled && !this.muted;
  }

  public isInitialized(): boolean {
    return this.ctx !== null;
  }

  public getScale(): ScaleName {
    return this.scale;
  }

  public getVolume(): number {
    return this.volume;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public isQuantized(): boolean {
    return this.quantize;
  }

  public getSoloOrganismId(): number | null {
    return this.soloOrganismId;
  }

  public setSoloOrganism(id: number | null): void {
    this.soloOrganismId = id;
  }

  public setScale(scale: ScaleName): void {
    this.scale = scale;
    this.rootMidi =
      scale === 'dorian' ? 48 : scale === 'wholetone' ? 52 : scale === 'pentatonic' ? 53 : 50;
    if (this.ctx && this.droneOscA && this.droneOscB) {
      const now = this.ctx.currentTime;
      this.droneOscA.frequency.setTargetAtTime(midiToFreq(this.rootMidi - 12), now, 0.8);
      this.droneOscB.frequency.setTargetAtTime(midiToFreq(this.rootMidi - 5), now, 0.8);
    }
  }

  public setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.applyMasterGain();
  }

  public setChoirBalance(b: number): void {
    this.choirBalance = clamp(b, 0, 1);
    if (this.ctx && this.choirGain && this.ambienceGain) {
      const now = this.ctx.currentTime;
      this.choirGain.gain.setTargetAtTime(0.35 + this.choirBalance * 0.75, now, 0.15);
      this.ambienceGain.gain.setTargetAtTime(0.95 - this.choirBalance * 0.5, now, 0.15);
    }
  }

  public setQuantize(q: boolean): void {
    this.quantize = q;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    this.applyMasterGain();
  }

  public async enable(): Promise<boolean> {
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return false;
        this.ctx = new AudioCtx();
        this.buildAudioGraph(this.ctx);
      }
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      this.enabled = true;
      this.muted = false;
      this.applyMasterGain();
      return true;
    } catch {
      return false;
    }
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.enabled && !this.muted ? this.volume : 0;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.12);
  }

  private buildAudioGraph(ctx: AudioContext): void {
    // Master safety dynamics compressor -> master gain -> analyser -> output
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 18;
    comp.ratio.value = 4.5;
    comp.attack.value = 0.012;
    comp.release.value = 0.24;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.82;
    this.waveformData = new Uint8Array(this.analyser.frequencyBinCount);
    this.spectrumData = new Uint8Array(this.analyser.frequencyBinCount);

    comp.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    if (typeof ctx.createMediaStreamDestination === 'function') {
      this.mediaDest = ctx.createMediaStreamDestination();
      this.masterGain.connect(this.mediaDest);
    }

    // Sub-mix buses
    this.choirGain = ctx.createGain();
    this.choirGain.gain.value = 0.35 + this.choirBalance * 0.75;
    this.choirGain.connect(comp);

    this.ambienceGain = ctx.createGain();
    this.ambienceGain.gain.value = 0.95 - this.choirBalance * 0.5;
    this.ambienceGain.connect(comp);

    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 0.72;
    this.dryBus.connect(this.choirGain);

    this.wetBus = ctx.createGain();
    this.wetBus.gain.value = 0.62;

    // 1. Procedural 4.0s Stereo Underwater Cathedral Convolution Reverb
    const convolver = ctx.createConvolver();
    convolver.buffer = this.createImpulseResponse(ctx, 4.0, 2.8);
    const reverbFilter = ctx.createBiquadFilter();
    reverbFilter.type = 'lowpass';
    reverbFilter.frequency.value = 2600;
    this.wetBus.connect(convolver);
    convolver.connect(reverbFilter);
    reverbFilter.connect(this.choirGain);

    // 2. Subtle Stereo Ping-Pong Delay
    const delayL = ctx.createDelay(1.0);
    const delayR = ctx.createDelay(1.0);
    delayL.delayTime.value = 0.38;
    delayR.delayTime.value = 0.54;
    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    fbL.gain.value = 0.26;
    fbR.gain.value = 0.24;
    const delayLp = ctx.createBiquadFilter();
    delayLp.type = 'lowpass';
    delayLp.frequency.value = 1750;
    const delayOut = ctx.createGain();
    delayOut.gain.value = 0.26;

    const panL = ctx.createStereoPanner();
    const panR = ctx.createStereoPanner();
    panL.pan.value = -0.65;
    panR.pan.value = 0.65;

    this.wetBus.connect(delayL);
    delayL.connect(delayLp);
    delayLp.connect(fbL);
    fbL.connect(delayR);
    delayR.connect(fbR);
    fbR.connect(delayL);
    delayL.connect(panL);
    delayR.connect(panR);
    panL.connect(delayOut);
    panR.connect(delayOut);
    delayOut.connect(this.choirGain);

    // 3. Fluid-reactive filtered deep ocean noise bed
    const noiseBuf = this.createPinkNoiseBuffer(ctx, 6.0);
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    this.oceanFilter = ctx.createBiquadFilter();
    this.oceanFilter.type = 'lowpass';
    this.oceanFilter.frequency.value = 240;
    this.oceanFilter.Q.value = 1.4;

    this.oceanGain = ctx.createGain();
    this.oceanGain.gain.value = 0.16;

    noiseSrc.connect(this.oceanFilter);
    this.oceanFilter.connect(this.oceanGain);
    this.oceanGain.connect(this.ambienceGain);
    noiseSrc.start();

    // 4. Warm abyssal sub-harmonic drone pad
    this.droneOscA = ctx.createOscillator();
    this.droneOscB = ctx.createOscillator();
    this.droneOscA.type = 'sine';
    this.droneOscB.type = 'triangle';
    this.droneOscA.frequency.value = midiToFreq(this.rootMidi - 12);
    this.droneOscB.frequency.value = midiToFreq(this.rootMidi - 5);

    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 280;

    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.055;

    this.droneOscA.connect(droneFilter);
    this.droneOscB.connect(droneFilter);
    droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.ambienceGain);
    this.droneOscA.start();
    this.droneOscB.start();
  }

  private createImpulseResponse(ctx: AudioContext, duration: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        // Progressive underwater high-frequency absorption
        lp = lp * (0.68 + t * 0.25) + white * (0.32 - t * 0.25);
        data[i] = lp * env * 0.72;
      }
    }
    return buf;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.065;
        b6 = white * 0.115926;
      }
    }
    return buf;
  }

  /**
   * Modulate ambient ocean bed and drone smoothly with fluid kinetic energy & glow.
   */
  public updateAmbience(fluidKineticEnergy: number, avgGlow: number, zoom: number): void {
    if (!this.ctx || !this.enabled || this.muted) return;
    const now = this.ctx.currentTime;
    const energyNorm = clamp(Math.sqrt(fluidKineticEnergy) / 48, 0, 1);
    const zoomFilter = clamp(1.15 - (zoom - 1) * 0.18, 0.55, 1.2);
    if (this.oceanFilter && this.oceanGain) {
      const cutoff = (170 + energyNorm * 460) * zoomFilter;
      this.oceanFilter.frequency.setTargetAtTime(cutoff, now, 0.25);
      this.oceanGain.gain.setTargetAtTime(0.11 + energyNorm * 0.14, now, 0.25);
    }
    if (this.droneGain) {
      this.droneGain.gain.setTargetAtTime(0.045 + clamp(avgGlow, 0, 1) * 0.045, now, 0.4);
    }

    // Gentle 4-chord cinematic ambient harmonic progression every ~22 seconds
    if (now - this.lastChordShift > 22) {
      this.lastChordShift = now;
      const prog =
        this.scale === 'dorian'
          ? [0, 3, 7, 5]
          : this.scale === 'wholetone'
          ? [0, 4, 8, 2]
          : [0, 7, 9, 5];
      this.chordIndex = (this.chordIndex + 1) % prog.length;
      this.chordOffset = prog[this.chordIndex]!;
      if (this.droneOscA && this.droneOscB) {
        const base = this.rootMidi - 12 + this.chordOffset;
        this.droneOscA.frequency.setTargetAtTime(midiToFreq(base), now, 2.2);
        this.droneOscB.frequency.setTargetAtTime(midiToFreq(base + 7), now, 2.2);
      }
    }
  }

  /**
   * Process queued biological musical triggers from the Ecosystem.
   */
  public processEvents(events: AudioTriggerEvent[]): void {
    if (!this.ctx || !this.enabled || this.muted || events.length === 0) {
      events.length = 0;
      return;
    }

    const now = this.ctx.currentTime;
    const limit = Math.min(events.length, 3);
    for (let i = 0; i < limit; i++) {
      const ev = events[i]!;
      const isSoloTarget = this.soloOrganismId === null || this.soloOrganismId === ev.organismId;
      if (this.activeVoices >= this.maxVoices && ev.voice !== 4) break;

      const minGap = ev.voice === 4 ? 0.02 : isSoloTarget && this.soloOrganismId !== null ? 0.06 : 0.11;
      if (now - this.lastNoteTime < minGap) continue;
      this.lastNoteTime = now;

      const startTime = this.quantize && ev.voice !== 4 ? this.quantizeTime(now) : now + 0.01;
      const gainScale =
        this.soloOrganismId === null ? 1.0 : isSoloTarget ? 1.35 : 0.14;

      this.triggerVoice(ev, startTime, gainScale);
    }
    events.length = 0;
  }

  private quantizeTime(now: number): number {
    const grid = 0.197;
    const next = Math.ceil((now + 0.015) / grid) * grid;
    return Math.min(next, now + 0.22);
  }

  private pickScaleFrequency(pitchFactor: number, octaveShift = 0): number {
    const scaleNotes = SCALES[this.scale];
    const idx = clamp(Math.floor(pitchFactor * scaleNotes.length), 0, scaleNotes.length - 1);
    const midi = this.rootMidi + scaleNotes[idx]! + octaveShift * 12;
    return midiToFreq(midi);
  }

  private triggerVoice(ev: AudioTriggerEvent, startTime: number, gainScale: number): void {
    const ctx = this.ctx!;
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(clamp((ev.nx - 0.5) * 1.6, -0.85, 0.85), startTime);

    const depthFilter = ctx.createBiquadFilter();
    depthFilter.type = 'lowpass';
    depthFilter.frequency.setValueAtTime(1400 + (1 - ev.ny) * 2800, startTime);

    depthFilter.connect(pan);
    pan.connect(this.dryBus!);
    pan.connect(this.wetBus!);

    const amp = clamp(ev.intensity * 0.14 * gainScale, 0.01, 0.26);
    this.activeVoices++;

    let duration = 1.8;
    if (ev.type === 'hunt') {
      // Crisp underwater chomp snap + warm resonant sub-thump on predation!
      const freq = this.pickScaleFrequency(ev.pitchFactor, 0);
      duration = 0.9;
      this.playChompSnap(ctx, depthFilter, startTime, freq, amp * 1.45);
    } else if (ev.type === 'gate') {
      // Resonant Conductor Harmonic Gate dual-interval chord chime
      const freq = this.pickScaleFrequency(ev.pitchFactor, 1);
      duration = 2.6;
      this.playHarmonicBell(ctx, depthFilter, startTime, freq, amp * 1.15, duration);
      this.playFmChime(ctx, depthFilter, startTime + 0.055, freq * 1.5, amp * 0.72, 1.85);
    } else if (ev.voice === 0) {
      const freq = this.pickScaleFrequency(ev.pitchFactor, 1);
      duration = 1.9;
      this.playFmChime(ctx, depthFilter, startTime, freq, amp, duration);
    } else if (ev.voice === 1) {
      const freq = this.pickScaleFrequency(ev.pitchFactor, 0);
      duration = 1.65;
      this.playKarplusPluck(ctx, depthFilter, startTime, freq, amp * 1.15, duration);
    } else if (ev.voice === 2) {
      const freq = this.pickScaleFrequency(ev.pitchFactor * 0.65, -1);
      duration = 2.4;
      this.playAbyssalCello(ctx, depthFilter, startTime, freq, amp * 1.25, duration);
    } else if (ev.voice === 4) {
      // Colossal Abyssal Leviathan Formant Whale Song
      const freq = midiToFreq(this.rootMidi - 12 + this.chordOffset);
      duration = 4.2;
      this.playWhaleSong(ctx, depthFilter, startTime, freq, amp * 1.45, duration);
    } else {
      const freq = this.pickScaleFrequency(ev.pitchFactor, 1);
      duration = 2.5;
      this.playHarmonicBell(ctx, depthFilter, startTime, freq, amp * 0.95, duration);
    }

    window.setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, Math.ceil((startTime - ctx.currentTime + duration) * 1000));
  }

  private playChompSnap(
    ctx: AudioContext,
    dest: AudioNode,
    t: number,
    freq: number,
    amp: number
  ): void {
    // Low resonant thump
    const sub = ctx.createOscillator();
    const subEnv = ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(Math.max(85, freq * 0.65), t);
    sub.frequency.exponentialRampToValueAtTime(42, t + 0.24);
    subEnv.gain.setValueAtTime(0.0001, t);
    subEnv.gain.linearRampToValueAtTime(amp * 1.2, t + 0.012);
    subEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    sub.connect(subEnv);
    subEnv.connect(dest);
    sub.start(t);
    sub.stop(t + 0.34);

    // Crisp bioluminescent chime confirmation
    const ping = ctx.createOscillator();
    const pingEnv = ctx.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(freq * 2.0, t + 0.02);
    ping.frequency.exponentialRampToValueAtTime(freq * 1.5, t + 0.48);
    pingEnv.gain.setValueAtTime(0.0001, t + 0.02);
    pingEnv.gain.linearRampToValueAtTime(amp * 0.65, t + 0.035);
    pingEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.58);
    ping.connect(pingEnv);
    pingEnv.connect(dest);
    ping.start(t + 0.02);
    ping.stop(t + 0.6);
  }

  private playFmChime(
    ctx: AudioContext,
    dest: AudioNode,
    t: number,
    freq: number,
    amp: number,
    dur: number
  ): void {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const env = ctx.createGain();

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(freq, t);
    mod.type = 'sine';
    mod.frequency.setValueAtTime(freq * 2.0, t);

    modGain.gain.setValueAtTime(freq * 1.35, t);
    modGain.gain.exponentialRampToValueAtTime(0.01, t + dur * 0.55);

    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(amp, t + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);
    env.connect(dest);

    carrier.start(t);
    mod.start(t);
    carrier.stop(t + dur + 0.05);
    mod.stop(t + dur + 0.05);
  }

  private playKarplusPluck(
    ctx: AudioContext,
    dest: AudioNode,
    t: number,
    freq: number,
    amp: number,
    dur: number
  ): void {
    // True Karplus-Strong synthesis into a short procedural buffer
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * dur);
    const period = Math.max(16, Math.round(sr / freq));
    const buf = ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);

    // Warm filtered noise burst to excite the string
    let prevNoise = 0;
    for (let i = 0; i < period; i++) {
      const n = Math.random() * 2 - 1;
      prevNoise = prevNoise * 0.45 + n * 0.55;
      out[i] = prevNoise;
    }
    const decay = 0.9945;
    for (let i = period; i < len; i++) {
      out[i] = (out[i - period]! + out[i - period + 1]!) * 0.5 * decay;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const env = ctx.createGain();
    env.gain.setValueAtTime(amp, t);
    env.gain.setValueAtTime(amp, t + dur * 0.7);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    src.connect(env);
    env.connect(dest);
    src.start(t);
  }

  private playAbyssalCello(
    ctx: AudioContext,
    dest: AudioNode,
    t: number,
    freq: number,
    amp: number,
    dur: number
  ): void {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, t);
    osc2.frequency.setValueAtTime(freq * 1.004, t);

    lp.type = 'lowpass';
    lp.Q.value = 2.6;
    lp.frequency.setValueAtTime(freq * 1.6, t);
    lp.frequency.exponentialRampToValueAtTime(freq * 4.2, t + dur * 0.25);
    lp.frequency.exponentialRampToValueAtTime(freq * 1.2, t + dur);

    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(amp, t + 0.22);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(env);
    env.connect(dest);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + dur + 0.05);
    osc2.stop(t + dur + 0.05);
  }

  private playHarmonicBell(
    ctx: AudioContext,
    dest: AudioNode,
    t: number,
    freq: number,
    amp: number,
    dur: number
  ): void {
    const ratios = [1, 2.0, 3.005];
    const weights = [0.6, 0.28, 0.14];
    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * ratios[i]!, t);
      const a = amp * weights[i]!;
      const d = dur * (1 - i * 0.18);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(a, t + 0.06 + i * 0.04);
      env.gain.exponentialRampToValueAtTime(0.0001, t + d);
      osc.connect(env);
      env.connect(dest);
      osc.start(t);
      osc.stop(t + d + 0.05);
    }
  }

  /** Interactive sound: muffled underwater sonar pulse for Shockwave tool. */
  public playShockwave(nx: number): void {
    if (!this.ctx || !this.enabled || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp((nx - 0.5) * 1.4, -0.8, 0.8);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, t);
    osc.frequency.exponentialRampToValueAtTime(36, t + 0.72);

    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.24, t + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);

    osc.connect(env);
    env.connect(pan);
    pan.connect(this.dryBus!);
    pan.connect(this.wetBus!);
    osc.start(t);
    osc.stop(t + 1.0);
  }

  /** Interactive sound: shimmering water droplet harmonic when dropping nutrients or lure. */
  public playDroplet(nx: number, pitchOffset = 0.6): void {
    if (!this.ctx || !this.enabled || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const freq = this.pickScaleFrequency(clamp(pitchOffset, 0, 1), 1);
    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp((nx - 0.5) * 1.4, -0.8, 0.8);
    pan.connect(this.dryBus!);
    pan.connect(this.wetBus!);
    this.playFmChime(ctx, pan, t, freq, 0.09, 1.1);
  }

  /** Haunting resonant formant-gliding whale call for Abyssal Leviathans. */
  private playWhaleSong(
    ctx: AudioContext,
    dest: AudioNode,
    t: number,
    baseFreq: number,
    amp: number,
    dur: number
  ): void {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const vibrato = ctx.createOscillator();
    const vibGain = ctx.createGain();
    const formant = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'sine';
    const fStart = baseFreq * 1.5;
    const fPeak = baseFreq * 2.25;
    const fEnd = baseFreq * 1.12;

    osc1.frequency.setValueAtTime(fStart, t);
    osc1.frequency.exponentialRampToValueAtTime(fPeak, t + dur * 0.34);
    osc1.frequency.exponentialRampToValueAtTime(fEnd, t + dur * 0.94);

    osc2.frequency.setValueAtTime(fStart * 0.5, t);
    osc2.frequency.exponentialRampToValueAtTime(fPeak * 0.5, t + dur * 0.34);
    osc2.frequency.exponentialRampToValueAtTime(fEnd * 0.5, t + dur * 0.94);

    vibrato.frequency.setValueAtTime(3.6, t);
    vibGain.gain.setValueAtTime(fStart * 0.018, t);
    vibrato.connect(vibGain);
    vibGain.connect(osc1.frequency);

    formant.type = 'bandpass';
    formant.Q.value = 3.8;
    formant.frequency.setValueAtTime(320, t);
    formant.frequency.exponentialRampToValueAtTime(760, t + dur * 0.38);
    formant.frequency.exponentialRampToValueAtTime(240, t + dur);

    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(amp, t + dur * 0.24);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc1.connect(formant);
    osc2.connect(formant);
    formant.connect(env);
    env.connect(dest);

    osc1.start(t);
    osc2.start(t);
    vibrato.start(t);
    osc1.stop(t + dur + 0.08);
    osc2.stop(t + dur + 0.08);
    vibrato.stop(t + dur + 0.08);
  }

  /** Returns live time-domain waveform bytes (0..255) for the Audio oscilloscope. */
  public getWaveform(): Uint8Array | null {
    if (!this.analyser || !this.enabled || this.muted) return null;
    this.analyser.getByteTimeDomainData(this.waveformData);
    return this.waveformData;
  }

  /** Returns live FFT frequency spectrum bytes (0..255) for the Audio spectrum visualizer. */
  public getSpectrum(): Uint8Array | null {
    if (!this.analyser || !this.enabled || this.muted) return null;
    this.analyser.getByteFrequencyData(this.spectrumData);
    return this.spectrumData;
  }

  /** Returns MediaStream containing live synthesized stereo audio for MediaRecorder clips. */
  public getAudioStream(): MediaStream | null {
    return this.mediaDest?.stream ?? null;
  }
}

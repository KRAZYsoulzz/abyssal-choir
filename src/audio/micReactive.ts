import { clamp } from '../sim/math';

export interface MicBandLevels {
  bass: number;
  mid: number;
  treble: number;
}

/**
 * Real-time microphone / room-music frequency band analyzer.
 * Translates ambient music bass, mids, and treble into live ocean impulses.
 */
export class MicReactor {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf = new Uint8Array(128);
  private active = false;

  public levels: MicBandLevels = { bass: 0, mid: 0, treble: 0 };

  public isActive(): boolean {
    return this.active;
  }

  public async enable(): Promise<boolean> {
    if (this.active) return true;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.74;
      src.connect(analyser);

      this.stream = stream;
      this.ctx = ctx;
      this.analyser = analyser;
      this.freqBuf = new Uint8Array(analyser.frequencyBinCount);
      this.active = true;
      return true;
    } catch {
      return false;
    }
  }

  public disable(): void {
    this.active = false;
    this.levels = { bass: 0, mid: 0, treble: 0 };
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.analyser = null;
  }

  public sample(): MicBandLevels {
    if (!this.active || !this.analyser) {
      this.levels.bass *= 0.85;
      this.levels.mid *= 0.85;
      this.levels.treble *= 0.85;
      return this.levels;
    }

    this.analyser.getByteFrequencyData(this.freqBuf);
    const n = this.freqBuf.length;
    let bSum = 0;
    let mSum = 0;
    let tSum = 0;

    // Bin width ~172Hz @ 44.1kHz -> 0..3 bass, 4..18 mid, 19..55 treble
    for (let i = 0; i < Math.min(4, n); i++) bSum += this.freqBuf[i]!;
    for (let i = 4; i < Math.min(20, n); i++) mSum += this.freqBuf[i]!;
    for (let i = 20; i < Math.min(58, n); i++) tSum += this.freqBuf[i]!;

    const b = clamp(bSum / (4 * 255) * 1.45, 0, 1);
    const m = clamp(mSum / (16 * 255) * 1.55, 0, 1);
    const t = clamp(tSum / (38 * 255) * 1.85, 0, 1);

    this.levels.bass = this.levels.bass * 0.45 + b * 0.55;
    this.levels.mid = this.levels.mid * 0.5 + m * 0.5;
    this.levels.treble = this.levels.treble * 0.5 + t * 0.5;
    return this.levels;
  }
}

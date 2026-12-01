/**
 * Composites the WebGL2 fluid layer and 2D organism/flora layer into
 * downloadable PNG snapshots or real-time MediaRecorder video+audio clips.
 */
export class AbyssalRecorder {
  private compCanvas: HTMLCanvasElement | null = null;
  private compCtx: CanvasRenderingContext2D | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private recording = false;

  public isRecording(): boolean {
    return this.recording;
  }

  public captureSnapshot(fluidCanvas: HTMLCanvasElement, ecoCanvas: HTMLCanvasElement): void {
    const w = ecoCanvas.width || window.innerWidth;
    const h = ecoCanvas.height || window.innerHeight;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(fluidCanvas, 0, 0, w, h);
    ctx.drawImage(ecoCanvas, 0, 0, w, h);

    const url = out.toDataURL('image/png');
    this.triggerDownload(url, `abyssal-choir-${Date.now()}.png`);
  }

  public startRecording(
    fluidCanvas: HTMLCanvasElement,
    ecoCanvas: HTMLCanvasElement,
    audioStream: MediaStream | null
  ): boolean {
    if (this.recording || typeof MediaRecorder === 'undefined') return false;

    const w = Math.min(1280, ecoCanvas.width || 1280);
    const h = Math.round((w * (ecoCanvas.height || 720)) / Math.max(1, ecoCanvas.width || 1280));

    this.compCanvas = document.createElement('canvas');
    this.compCanvas.width = w;
    this.compCanvas.height = h;
    this.compCtx = this.compCanvas.getContext('2d');
    if (!this.compCtx) return false;

    this.pushFrame(fluidCanvas, ecoCanvas);

    const videoStream = this.compCanvas.captureStream(30);
    const combined = new MediaStream();
    for (const t of videoStream.getVideoTracks()) combined.addTrack(t);
    if (audioStream) {
      for (const t of audioStream.getAudioTracks()) combined.addTrack(t);
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

    try {
      this.chunks = [];
      this.mediaRecorder = mimeType
        ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 4_500_000 })
        : new MediaRecorder(combined);

      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks.push(e.data);
      };
      this.mediaRecorder.onstop = () => {
        const type = mimeType || 'video/webm';
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(this.chunks, { type });
        const url = URL.createObjectURL(blob);
        this.triggerDownload(url, `abyssal-choir-${Date.now()}.${ext}`);
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
        this.chunks = [];
      };
      this.mediaRecorder.start(250);
      this.recording = true;
      return true;
    } catch {
      this.recording = false;
      this.mediaRecorder = null;
      return false;
    }
  }

  public pushFrame(fluidCanvas: HTMLCanvasElement, ecoCanvas: HTMLCanvasElement): void {
    if (!this.recording || !this.compCanvas || !this.compCtx) return;
    const w = this.compCanvas.width;
    const h = this.compCanvas.height;
    this.compCtx.drawImage(fluidCanvas, 0, 0, w, h);
    this.compCtx.drawImage(ecoCanvas, 0, 0, w, h);
  }

  public stopRecording(): void {
    if (!this.recording || !this.mediaRecorder) return;
    this.recording = false;
    try {
      this.mediaRecorder.stop();
    } catch {
      // ignore stop race
    }
    this.mediaRecorder = null;
  }

  private triggerDownload(url: string, filename: string): void {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

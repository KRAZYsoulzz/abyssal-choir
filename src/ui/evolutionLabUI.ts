import {
  EVOLUTION_GOAL_META,
  EvolutionGoal,
  EvolutionProgress,
  runEvolutionChamber,
} from '../sim/evolutionEngine';
import { cloneGenome, Genome, getDietArchetype, VOICE_NAMES } from '../sim/genome';
import { clamp } from '../sim/math';

export interface EvolutionLabCallbacks {
  onReleaseChampion(genome: Genome, count: number, label: string): void;
  onStatusMessage(msg: string): void;
}

/**
 * Controls the 500-Generation Fast-Forward Evolution Chamber tab inside Gene Lab.
 * Executes genetic tournament selection inside a background Web Worker so the
 * live WebGL2 ocean stays locked at 60fps while breeding specialized species!
 */
export class EvolutionChamberController {
  private selectedGoal: EvolutionGoal = 'speed';
  private worker: Worker | null = null;
  private running = false;
  private championGenome: Genome | null = null;
  private lastProgress: EvolutionProgress | null = null;

  private curveCanvas: HTMLCanvasElement;
  private statusEl: HTMLElement;
  private statsEl: HTMLElement;
  private runBtn: HTMLButtonElement;
  private releaseOneBtn: HTMLButtonElement;
  private releaseShoalBtn: HTMLButtonElement;

  constructor(private callbacks: EvolutionLabCallbacks) {
    this.curveCanvas = document.getElementById('evo-curve-canvas') as HTMLCanvasElement;
    this.statusEl = document.getElementById('evo-chamber-status')!;
    this.statsEl = document.getElementById('evo-chamber-stats')!;
    this.runBtn = document.getElementById('btn-run-evolution') as HTMLButtonElement;
    this.releaseOneBtn = document.getElementById('btn-release-champ') as HTMLButtonElement;
    this.releaseShoalBtn = document.getElementById('btn-release-champ-shoal') as HTMLButtonElement;

    this.bindEvents();
  }

  private bindEvents(): void {
    // Gene Lab modal tab switcher (Splicer vs 500-Gen Evolution Chamber)
    const tabBtns = document.querySelectorAll<HTMLButtonElement>('[data-lab-tab]');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.labTab!;
        tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll<HTMLElement>('[data-lab-pane]').forEach((pane) => {
          pane.classList.toggle('hidden', pane.dataset.labPane !== target);
        });
        if (target === 'chamber' && this.lastProgress) {
          this.drawFitnessCurve(this.lastProgress.history);
        }
      });
    });

    // Goal preset pills
    const goalBtns = document.querySelectorAll<HTMLButtonElement>('[data-evo-goal]');
    goalBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedGoal = btn.dataset.evoGoal as EvolutionGoal;
        goalBtns.forEach((b) => b.classList.toggle('active', b === btn));
        const meta = EVOLUTION_GOAL_META[this.selectedGoal];
        this.statusEl.textContent = `${meta.name} — ${meta.subtitle}`;
      });
    });

    this.runBtn.addEventListener('click', () => {
      if (!this.running) this.startEvolution();
    });

    this.releaseOneBtn.addEventListener('click', () => {
      if (!this.championGenome) return;
      const label = `${EVOLUTION_GOAL_META[this.selectedGoal].badge}-500`;
      this.callbacks.onReleaseChampion(cloneGenome(this.championGenome), 1, label);
    });

    this.releaseShoalBtn.addEventListener('click', () => {
      if (!this.championGenome) return;
      const label = `${EVOLUTION_GOAL_META[this.selectedGoal].badge}-500`;
      this.callbacks.onReleaseChampion(cloneGenome(this.championGenome), 5, label);
    });
  }

  public startEvolution(generations = 500): void {
    this.running = true;
    this.runBtn.disabled = true;
    this.runBtn.textContent = 'Evolving 500 Generations...';
    this.releaseOneBtn.disabled = true;
    this.releaseShoalBtn.disabled = true;
    this.statusEl.textContent = `Running background tournament selection (${EVOLUTION_GOAL_META[this.selectedGoal].name})...`;

    const seed = (Date.now() ^ Math.floor(Math.random() * 1e7)) >>> 0;

    if (typeof Worker !== 'undefined') {
      try {
        if (this.worker) this.worker.terminate();
        this.worker = new Worker(new URL('../workers/evolutionWorker.ts', import.meta.url), {
          type: 'module',
        });
        let receivedAny = false;
        const watchdog = window.setTimeout(() => {
          if (!receivedAny && this.running) {
            this.worker?.terminate();
            this.worker = null;
            this.runFallbackSync(generations, seed);
          }
        }, 4500);
        this.worker.onmessage = (e: MessageEvent) => {
          receivedAny = true;
          window.clearTimeout(watchdog);
          const payload = e.data as Omit<EvolutionProgress, 'bestGenome'> & {
            bestGenome: Omit<Genome, 'weights'> & { weights: number[] };
          };
          const genome: Genome = {
            ...payload.bestGenome,
            weights: new Float32Array(payload.bestGenome.weights),
          };
          this.handleProgress({ ...payload, bestGenome: genome });
        };
        this.worker.onerror = () => {
          window.clearTimeout(watchdog);
          if (this.running) this.runFallbackSync(generations, seed);
        };
        this.worker.onmessageerror = () => {
          window.clearTimeout(watchdog);
          if (this.running) this.runFallbackSync(generations, seed);
        };
        this.worker.postMessage({ goal: this.selectedGoal, generations, seed });
        return;
      } catch {
        // Fallback below if Worker blocked
      }
    }

    this.runFallbackSync(generations, seed);
  }

  private runFallbackSync(generations: number, seed: number): void {
    const final = runEvolutionChamber(this.selectedGoal, generations, 36, seed);
    this.handleProgress(final);
  }

  private handleProgress(p: EvolutionProgress): void {
    this.lastProgress = p;
    this.championGenome = cloneGenome(p.bestGenome);
    this.drawFitnessCurve(p.history);

    const g = p.bestGenome;
    this.statsEl.textContent = `GEN ${p.generation}/${p.totalGenerations} · FITNESS ${p.bestFitness.toFixed(
      1
    )} · ${getDietArchetype(g.diet).toUpperCase()} · ${VOICE_NAMES[g.musicalVoice]}`;

    if (p.done) {
      this.running = false;
      this.runBtn.disabled = false;
      this.runBtn.textContent = 'Evolve 500 Generations';
      this.releaseOneBtn.disabled = false;
      this.releaseShoalBtn.disabled = false;
      const meta = EVOLUTION_GOAL_META[this.selectedGoal];
      this.statusEl.textContent = `Champion ${meta.badge}-500 bred! Ready to release into the live ocean.`;
      this.callbacks.onStatusMessage(`Evolution Chamber bred ${meta.name} champion (Fitness ${p.bestFitness.toFixed(1)})`);
    }
  }

  private drawFitnessCurve(history: number[]): void {
    const canvas = this.curveCanvas;
    const width = 460;
    const height = 112;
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

    if (history.length < 2) {
      ctx.restore();
      return;
    }

    const padX = 10;
    const padY = 14;
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;
    const minV = Math.min(...history) * 0.92;
    const maxV = Math.max(minV + 10, Math.max(...history) * 1.04);

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(170, 218, 236, 0.08)';
    ctx.lineWidth = 1;
    for (let g = 0; g <= 2; g++) {
      const y = padY + (plotH * g) / 2;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(width - padX, y);
      ctx.stroke();
    }

    // Fitness area & glowing curve
    ctx.beginPath();
    for (let i = 0; i < history.length; i++) {
      const x = padX + (i / (history.length - 1)) * plotW;
      const y = padY + plotH - clamp((history[i]! - minV) / (maxV - minV), 0, 1) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(92, 225, 230, 0.95)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.lineTo(width - padX, padY + plotH);
    ctx.lineTo(padX, padY + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padY, 0, padY + plotH);
    grad.addColorStop(0, 'rgba(92, 225, 230, 0.28)');
    grad.addColorStop(1, 'rgba(92, 225, 230, 0.01)');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(176, 228, 240, 0.72)';
    ctx.fillText(`GEN 1 (${history[0]!.toFixed(1)})`, padX, height - 3);
    ctx.textAlign = 'right';
    ctx.fillText(`PEAK ${history[history.length - 1]!.toFixed(1)}`, width - padX, height - 3);

    ctx.restore();
  }
}

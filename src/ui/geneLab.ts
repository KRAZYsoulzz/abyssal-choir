import { drawOrganism } from '../render/organismRenderer';
import { Ecosystem, Organism } from '../sim/ecosystem';
import {
  cloneGenome,
  createArchetypeGenome,
  crossoverGenomes,
  Genome,
  getDietArchetype,
  mutateGenome,
  parseSpecimenCard,
  serializeSpecimen,
  VOICE_NAMES,
} from '../sim/genome';
import { clamp, hslCss, Rng } from '../sim/math';
import { NeuralNet } from '../sim/neuralNet';

export interface GeneLabCallbacks {
  onRelease(genome: Genome, count: number, label: string): void;
  onStatusMessage(msg: string): void;
}

/**
 * Manages the Gene Lab (Splicer) workbench:
 * Parent A / B selection, visual trait comparison, crossover & mutation sliders,
 * live swimming Petri-Dish preview canvas, and Specimen Card JSON export/import.
 */
export class GeneLabController {
  private parentA: { genome: Genome; label: string; gen: number } | null = null;
  private parentB: { genome: Genome; label: string; gen: number } | null = null;
  private hybridGenome: Genome | null = null;
  private previewOrg: Organism | null = null;

  private balance = 0.5;
  private mutationStrength = 0.22;
  private rng = new Rng(774123);
  private previewTime = 0;
  private isOpen = false;

  private modalEl: HTMLElement;
  private petriCanvas: HTMLCanvasElement;
  private parentALabelEl: HTMLElement;
  private parentBLabelEl: HTMLElement;
  private hybridSummaryEl: HTMLElement;
  private traitsContainerEl: HTMLElement;
  private balanceInput: HTMLInputElement;
  private mutationInput: HTMLInputElement;
  private jsonArea: HTMLTextAreaElement;
  private statusEl: HTMLElement;

  constructor(
    private eco: Ecosystem,
    private callbacks: GeneLabCallbacks
  ) {
    this.modalEl = document.getElementById('gene-lab-modal')!;
    this.petriCanvas = document.getElementById('petri-canvas') as HTMLCanvasElement;
    this.parentALabelEl = document.getElementById('parent-a-label')!;
    this.parentBLabelEl = document.getElementById('parent-b-label')!;
    this.hybridSummaryEl = document.getElementById('hybrid-summary')!;
    this.traitsContainerEl = document.getElementById('gene-traits-list')!;
    this.balanceInput = document.getElementById('splice-balance') as HTMLInputElement;
    this.mutationInput = document.getElementById('splice-mutation') as HTMLInputElement;
    this.jsonArea = document.getElementById('specimen-json-io') as HTMLTextAreaElement;
    this.statusEl = document.getElementById('gene-lab-status')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    document.getElementById('close-gene-lab')?.addEventListener('click', () => this.close());
    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) this.close();
    });

    this.balanceInput.addEventListener('input', () => {
      this.balance = Number(this.balanceInput.value);
      this.recomputeHybrid();
    });
    this.mutationInput.addEventListener('input', () => {
      this.mutationStrength = Number(this.mutationInput.value);
      this.recomputeHybrid();
    });

    document.getElementById('btn-pick-random-a')?.addEventListener('click', () => {
      this.pickRandomParent('A');
    });
    document.getElementById('btn-pick-random-b')?.addEventListener('click', () => {
      this.pickRandomParent('B');
    });
    document.getElementById('btn-resplice')?.addEventListener('click', () => {
      this.recomputeHybrid();
      this.setStatus('Synthesized new genetic crossover.');
    });
    document.getElementById('btn-mutate-only')?.addEventListener('click', () => {
      if (!this.hybridGenome) this.ensureParents();
      if (this.hybridGenome) {
        this.hybridGenome = mutateGenome(
          this.hybridGenome,
          this.rng,
          0.26,
          Math.max(0.25, this.mutationStrength)
        );
        this.rebuildPreviewOrganism();
        this.renderTraits();
        this.setStatus('Applied directed mutagenesis to hybrid.');
      }
    });

    document.getElementById('btn-release-one')?.addEventListener('click', () => {
      if (!this.hybridGenome) return;
      const label = this.makeHybridName();
      this.callbacks.onRelease(cloneGenome(this.hybridGenome), 1, label);
      this.setStatus(`Released ${label} into the abyss.`);
    });

    document.getElementById('btn-release-shoal')?.addEventListener('click', () => {
      if (!this.hybridGenome) return;
      const label = this.makeHybridName();
      this.callbacks.onRelease(cloneGenome(this.hybridGenome), 5, label);
      this.setStatus(`Released shoal of 5 ${label} specimens.`);
    });

    document.getElementById('btn-export-specimen')?.addEventListener('click', () => {
      if (!this.hybridGenome) return;
      const card = serializeSpecimen(this.hybridGenome, this.makeHybridName(), this.getHybridGen());
      const json = JSON.stringify(card, null, 2);
      this.jsonArea.value = json;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(json).catch(() => {});
      }
      this.setStatus('Exported Specimen Card JSON (copied to clipboard).');
    });

    document.getElementById('btn-import-specimen')?.addEventListener('click', () => {
      const raw = this.jsonArea.value.trim();
      if (!raw) {
        this.setStatus('Paste a Specimen Card JSON payload first.');
        return;
      }
      try {
        const parsed = parseSpecimenCard(raw);
        this.parentA = {
          genome: parsed.genome,
          label: parsed.speciesName,
          gen: parsed.generation,
        };
        this.hybridGenome = cloneGenome(parsed.genome);
        this.rebuildPreviewOrganism();
        this.renderParentBadges();
        this.renderTraits();
        this.setStatus(`Imported specimen ${parsed.speciesName} (Gen ${parsed.generation}).`);
      } catch (err) {
        this.setStatus(err instanceof Error ? err.message : 'Invalid JSON specimen card.');
      }
    });
  }

  public open(): void {
    this.ensureParents();
    this.isOpen = true;
    this.modalEl.classList.add('open');
    this.modalEl.setAttribute('aria-hidden', 'false');
    this.renderParentBadges();
    this.renderTraits();
  }

  public close(): void {
    this.isOpen = false;
    this.modalEl.classList.remove('open');
    this.modalEl.setAttribute('aria-hidden', 'true');
  }

  public toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  public getIsOpen(): boolean {
    return this.isOpen;
  }

  public setParentFromOrganism(slot: 'A' | 'B', org: Organism): void {
    const entry = {
      genome: cloneGenome(org.genome),
      label: `${org.speciesName} #${org.id}`,
      gen: org.generation,
    };
    if (slot === 'A') this.parentA = entry;
    else this.parentB = entry;
    this.ensureParents();
    this.recomputeHybrid();
    this.renderParentBadges();
    this.setStatus(`Loaded ${entry.label} into Parent ${slot}.`);
  }

  private ensureParents(): void {
    if (!this.parentA) this.pickRandomParent('A', false);
    if (!this.parentB) this.pickRandomParent('B', false);
    if (!this.hybridGenome) this.recomputeHybrid();
  }

  private pickRandomParent(slot: 'A' | 'B', recompute = true): void {
    if (this.eco.organisms.length > 0) {
      const org = this.eco.organisms[Math.floor(Math.random() * this.eco.organisms.length)]!;
      const entry = {
        genome: cloneGenome(org.genome),
        label: `${org.speciesName} #${org.id}`,
        gen: org.generation,
      };
      if (slot === 'A') this.parentA = entry;
      else this.parentB = entry;
    } else {
      const g = createArchetypeGenome(this.rng, slot === 'A' ? 'grazer' : 'predator');
      const entry = { genome: g, label: slot === 'A' ? 'Archive Grazer' : 'Archive Hunter', gen: 1 };
      if (slot === 'A') this.parentA = entry;
      else this.parentB = entry;
    }
    if (recompute) {
      this.recomputeHybrid();
      this.renderParentBadges();
    }
  }

  private recomputeHybrid(): void {
    if (!this.parentA || !this.parentB) return;
    const crossed = crossoverGenomes(this.parentA.genome, this.parentB.genome, this.rng, this.balance);
    this.hybridGenome =
      this.mutationStrength > 0.01
        ? mutateGenome(crossed, this.rng, 0.18, this.mutationStrength)
        : crossed;
    this.rebuildPreviewOrganism();
    this.renderTraits();
  }

  private getHybridGen(): number {
    return Math.max(this.parentA?.gen ?? 1, this.parentB?.gen ?? 1) + 1;
  }

  private makeHybridName(): string {
    const a = (this.parentA?.label.split('-')[0] ?? 'Lumina').slice(0, 4);
    const b = (this.parentB?.label.split('-')[0] ?? 'Vela').slice(-4).toLowerCase();
    return `${a}${b}-X`;
  }

  private rebuildPreviewOrganism(): void {
    if (!this.hybridGenome) return;
    const g = this.hybridGenome;
    const cx = 130;
    const cy = 130;
    const segLen = 5.2 + g.bodySize * 4.0;
    const spine = Array.from({ length: g.segments }, (_, i) => ({
      x: cx - i * segLen,
      y: cy,
    }));
    this.previewOrg = {
      id: 0,
      cladeId: 0,
      speciesName: this.makeHybridName(),
      generation: this.getHybridGen(),
      genome: cloneGenome(g),
      brain: new NeuralNet(),
      isLeviathan: g.bodySize >= 2.35,
      x: cx,
      y: cy,
      z: 0,
      vx: 0,
      vy: 0,
      angle: 0,
      angularVel: 0,
      energy: 150,
      maxEnergy: 180,
      age: 10,
      maxAge: 200,
      offspringCount: 0,
      swimPhase: 0,
      pacemakerPhase: 0,
      glow: 0.72,
      singCooldown: 0,
      biteCooldown: 0,
      reproCooldown: 0,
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
  }

  private renderParentBadges(): void {
    if (this.parentA) {
      this.parentALabelEl.innerHTML = `<span class="swatch" style="background:${hslCss(
        this.parentA.genome.hue,
        0.9,
        0.62
      )}"></span>${this.parentA.label}`;
    }
    if (this.parentB) {
      this.parentBLabelEl.innerHTML = `<span class="swatch" style="background:${hslCss(
        this.parentB.genome.hue,
        0.9,
        0.62
      )}"></span>${this.parentB.label}`;
    }
  }

  private renderTraits(): void {
    if (!this.hybridGenome || !this.parentA || !this.parentB) return;
    const h = this.hybridGenome;
    const a = this.parentA.genome;
    const b = this.parentB.genome;

    const archetype = getDietArchetype(h.diet);
    const voice = VOICE_NAMES[h.musicalVoice];
    this.hybridSummaryEl.textContent = `${this.makeHybridName()} · ${archetype.toUpperCase()} · ${voice}`;

    const rows: Array<{ label: string; normH: number; normA: number; normB: number; display: string }> = [
      {
        label: 'Body Scale',
        normH: (h.bodySize - 0.65) / 1.45,
        normA: (a.bodySize - 0.65) / 1.45,
        normB: (b.bodySize - 0.65) / 1.45,
        display: `${h.bodySize.toFixed(2)}×`,
      },
      {
        label: 'Spine Segs',
        normH: (h.segments - 3) / 7,
        normA: (a.segments - 3) / 7,
        normB: (b.segments - 3) / 7,
        display: `${h.segments}`,
      },
      {
        label: 'Propulsion',
        normH: (h.finLength - 0.35) / 1.45,
        normA: (a.finLength - 0.35) / 1.45,
        normB: (b.finLength - 0.35) / 1.45,
        display: `${Math.round(((h.finLength - 0.35) / 1.45) * 100)}%`,
      },
      {
        label: 'Trophic Diet',
        normH: h.diet,
        normA: a.diet,
        normB: b.diet,
        display: archetype,
      },
      {
        label: 'Sensory Arc',
        normH: (h.sensorRange - 75) / 155,
        normA: (a.sensorRange - 75) / 155,
        normB: (b.sensorRange - 75) / 155,
        display: `${Math.round(h.sensorRange)}u`,
      },
      {
        label: 'Metabolism',
        normH: (h.metabolism - 0.65) / 0.8,
        normA: (a.metabolism - 0.65) / 0.8,
        normB: (b.metabolism - 0.65) / 0.8,
        display: `${h.metabolism.toFixed(2)}×`,
      },
    ];

    this.traitsContainerEl.innerHTML = rows
      .map((r) => {
        const pctH = clamp(r.normH * 100, 3, 98).toFixed(1);
        const pctA = clamp(r.normA * 100, 2, 98).toFixed(1);
        const pctB = clamp(r.normB * 100, 2, 98).toFixed(1);
        return `
          <div class="gene-trait-row">
            <span class="gene-trait-label">${r.label}</span>
            <div class="gene-trait-track">
              <span class="gene-trait-fill" style="width:${pctH}%; background:${hslCss(h.hue, 0.85, 0.62, 0.85)}"></span>
              <span class="gene-marker marker-a" style="left:${pctA}%" title="Parent A"></span>
              <span class="gene-marker marker-b" style="left:${pctB}%" title="Parent B"></span>
            </div>
            <span class="gene-trait-val">${r.display}</span>
          </div>`;
      })
      .join('');
  }

  private setStatus(msg: string): void {
    this.statusEl.textContent = msg;
    this.callbacks.onStatusMessage(msg);
  }

  /** Animates the hybrid swimming gracefully inside the Petri-Dish canvas when open. */
  public renderPreview(dt: number): void {
    if (!this.isOpen || !this.previewOrg) return;
    const canvas = this.petriCanvas;
    const size = 248;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    this.previewTime += dt;
    const org = this.previewOrg;
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Gentle orbital figure-8 swimming motion inside the circular petri dish
    const orbitAngle = this.previewTime * (0.75 + org.genome.metabolism * 0.35);
    const orbitR = 46;
    const nextX = cx + Math.cos(orbitAngle) * orbitR;
    const nextY = cy + Math.sin(orbitAngle * 1.0) * orbitR * 0.82;
    org.angle = Math.atan2(nextY - org.y, nextX - org.x);
    org.x = nextX;
    org.y = nextY;
    org.swimPhase += dt * (5.2 + org.genome.finLength * 2.2);
    org.pacemakerPhase += dt * org.genome.pulseFreq * Math.PI * 2;
    org.glow = 0.55 + 0.35 * Math.sin(org.pacemakerPhase);

    // Follow-the-leader articulated spine update
    const segLen = 5.2 + org.genome.bodySize * 4.0;
    org.spine[0]!.x = org.x;
    org.spine[0]!.y = org.y;
    for (let i = 1; i < org.spine.length; i++) {
      const prev = org.spine[i - 1]!;
      const cur = org.spine[i]!;
      let dx = cur.x - prev.x;
      let dy = cur.y - prev.y;
      const dist = Math.hypot(dx, dy) || 1;
      dx /= dist;
      dy /= dist;
      const wave = Math.sin(org.swimPhase - i * 0.75) * 0.24 * (i / org.spine.length);
      const nx = dx - dy * wave;
      const ny = dy + dx * wave;
      const nLen = Math.hypot(nx, ny) || 1;
      cur.x = prev.x + (nx / nLen) * segLen;
      cur.y = prev.y + (ny / nLen) * segLen;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    // Circular petri dish glass substrate
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.47, 0, Math.PI * 2);
    ctx.clip();

    const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, size * 0.48);
    bg.addColorStop(0, '#071c28');
    bg.addColorStop(0.75, '#030e17');
    bg.addColorStop(1, '#02080e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // Subtle scientific calibration rings inside petri dish
    ctx.strokeStyle = 'rgba(150, 212, 232, 0.09)';
    ctx.lineWidth = 1;
    for (const r of [38, 76, 110]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - 110, cy);
    ctx.lineTo(cx + 110, cy);
    ctx.moveTo(cx, cy - 110);
    ctx.lineTo(cx, cy + 110);
    ctx.stroke();

    // Scale up slightly for clear inspection of morphology
    ctx.translate(cx, cy);
    ctx.scale(1.38, 1.38);
    ctx.translate(-cx, -cy);
    drawOrganism(ctx, org, this.previewTime);
    ctx.restore();

    // Outer glass rim sheen
    ctx.strokeStyle = 'rgba(162, 224, 240, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.47, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }
}

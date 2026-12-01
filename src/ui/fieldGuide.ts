export type ExpeditionId =
  | 'stir'
  | 'inspect'
  | 'surgery'
  | 'pilot'
  | 'conduct'
  | 'titan';

interface ExpeditionStep {
  id: ExpeditionId;
  title: string;
  hint: string;
}

const EXPEDITION_STEPS: readonly ExpeditionStep[] = [
  {
    id: 'stir',
    title: 'Stir a Vortex',
    hint: 'Drag across the ocean to swirl the Navier-Stokes fluid & bend the kelp.',
  },
  {
    id: 'inspect',
    title: 'Read a Living Mind',
    hint: 'Tap any glowing creature to lock Microscope & watch its neural net fire.',
  },
  {
    id: 'surgery',
    title: 'Perform Brain Surgery',
    hint: 'Tap a synapse/neuron in the Microscope or press Reward / Mutate Brain.',
  },
  {
    id: 'pilot',
    title: 'Take the Helm',
    hint: 'Tap Pilot Organism in the Microscope and swim through a shoal.',
  },
  {
    id: 'conduct',
    title: 'Conduct the Reef',
    hint: 'Place a Harmonic Gate (8) or Vortex Turbine (9) to sculpt living music.',
  },
  {
    id: 'titan',
    title: 'Ascend a Titan',
    hint: 'Summon a Leviathan (7) or breed a 500-gen Champion in Evolution Lab.',
  },
];

export const TOOL_TOUCH_HINTS: Record<string, string> = {
  stir: 'Stir · Drag across the water to swirl currents and bend seafloor flora',
  nutrient: 'Nutrients · Drag or tap to scatter glowing plankton food clouds',
  thermal: 'Thermal · Drag for warm rising plume · Alt / Right-click for cold eddy',
  lure: 'Lure · Tap to drop a glowing pheromone beacon that draws nearby schools',
  shockwave: 'Shockwave · Tap to emit an underwater sonar pressure wave',
  seed: 'Seed · Tap anywhere to drop a newly spawned organism into the basin',
  leviathan: 'Leviathan · Tap to summon a colossal 14-segment whale-song giant',
  gate: 'Harmonic Gate · Tap to place a musical ring (tap an existing gate to remove)',
  turbine: 'Vortex Turbine · Tap to place a spinning current gyre (tap again to reverse)',
};

export interface FieldGuideCallbacks {
  onReplayFilm(): void;
  onRecordTrailer(): void;
  onClearConductor(): void;
  onDiscoveryCompleted(title: string, completedCount: number, total: number): void;
}

/**
 * Manages the in-app Museum Field Guide modal (4 illustrated tabs),
 * Contextual Mobile Tool Hint pill, and auto-detected 6-step Field Expedition.
 */
export class FieldGuideController {
  private completed = new Set<ExpeditionId>();
  private modalEl: HTMLElement;
  private expeditionPanelEl: HTMLElement;
  private expeditionBadgeEl: HTMLElement;
  private expeditionListEl: HTMLElement;
  private toolHintEl: HTMLElement;
  private hintTimer: number | null = null;
  private guideOpen = false;
  private expeditionOpen = false;

  constructor(private callbacks: FieldGuideCallbacks) {
    this.modalEl = document.getElementById('field-guide-modal')!;
    this.expeditionPanelEl = document.getElementById('expedition-panel')!;
    this.expeditionBadgeEl = document.getElementById('expedition-pill')!;
    this.expeditionListEl = document.getElementById('expedition-list')!;
    this.toolHintEl = document.getElementById('tool-hint-pill')!;

    this.bindEvents();
    this.renderExpedition();
  }

  private bindEvents(): void {
    document.getElementById('toggle-guide')?.addEventListener('click', () => this.toggleGuide());
    document.getElementById('close-guide')?.addEventListener('click', () => this.closeGuide());
    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) this.closeGuide();
    });

    // Guide tab switching
    const tabs = document.querySelectorAll<HTMLButtonElement>('[data-guide-tab]');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.guideTab!;
        tabs.forEach((t) => t.classList.toggle('active', t === tab));
        document.querySelectorAll<HTMLElement>('[data-guide-pane]').forEach((pane) => {
          pane.classList.toggle('hidden', pane.dataset.guidePane !== target);
        });
      });
    });

    document.getElementById('btn-replay-film')?.addEventListener('click', () => {
      this.closeGuide();
      this.callbacks.onReplayFilm();
    });

    document.getElementById('btn-record-trailer')?.addEventListener('click', () => {
      this.closeGuide();
      this.callbacks.onRecordTrailer();
    });

    document.getElementById('btn-clear-conductor')?.addEventListener('click', () => {
      this.callbacks.onClearConductor();
    });

    this.expeditionBadgeEl.addEventListener('click', () => {
      this.expeditionOpen = !this.expeditionOpen;
      this.expeditionPanelEl.classList.toggle('open', this.expeditionOpen);
    });
    document.getElementById('close-expedition')?.addEventListener('click', () => {
      this.expeditionOpen = false;
      this.expeditionPanelEl.classList.remove('open');
    });
  }

  public openGuide(): void {
    this.guideOpen = true;
    this.modalEl.classList.add('open');
    this.modalEl.setAttribute('aria-hidden', 'false');
  }

  public closeGuide(): void {
    this.guideOpen = false;
    this.modalEl.classList.remove('open');
    this.modalEl.setAttribute('aria-hidden', 'true');
  }

  public toggleGuide(): void {
    if (this.guideOpen) this.closeGuide();
    else this.openGuide();
  }

  public isGuideOpen(): boolean {
    return this.guideOpen;
  }

  public showToolHint(tool: string): void {
    const msg = TOOL_TOUCH_HINTS[tool];
    if (!msg) return;
    this.toolHintEl.textContent = msg;
    this.toolHintEl.classList.add('visible');
    if (this.hintTimer !== null) window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => {
      this.toolHintEl.classList.remove('visible');
    }, 3400);
  }

  public markDiscovered(id: ExpeditionId): void {
    if (this.completed.has(id)) return;
    this.completed.add(id);
    this.renderExpedition();
    const step = EXPEDITION_STEPS.find((s) => s.id === id);
    if (step) {
      this.callbacks.onDiscoveryCompleted(step.title, this.completed.size, EXPEDITION_STEPS.length);
    }
  }

  public getCompletedCount(): number {
    return this.completed.size;
  }

  private renderExpedition(): void {
    const count = this.completed.size;
    const total = EXPEDITION_STEPS.length;
    this.expeditionBadgeEl.textContent =
      count === total ? `✦ Expedition Complete (${total}/${total})` : `✦ Expedition ${count}/${total}`;
    this.expeditionBadgeEl.classList.toggle('complete', count === total);

    this.expeditionListEl.innerHTML = EXPEDITION_STEPS.map((s) => {
      const done = this.completed.has(s.id);
      return `<li class="exp-item ${done ? 'done' : ''}">
        <span class="exp-check">${done ? '✓' : '○'}</span>
        <div>
          <strong class="exp-title">${s.title}</strong>
          <p class="exp-hint">${s.hint}</p>
        </div>
      </li>`;
    }).join('');
  }
}

import { CladeRecord, Ecosystem } from '../sim/ecosystem';
import { clamp, hslCss } from '../sim/math';

/**
 * Renders the live Phylogenetic Tree of diverging species clades onto a high-DPI canvas.
 */
export function drawPhylogenyTree(canvas: HTMLCanvasElement, eco: Ecosystem): void {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(220, rect.width || 276);
  const height = Math.max(150, rect.height || 176);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const clades = Array.from(eco.clades.values());
  if (clades.length === 0) {
    ctx.restore();
    return;
  }

  // Sort clades via DFS from roots so branches never cross awkwardly
  const childrenMap = new Map<number | null, CladeRecord[]>();
  for (const c of clades) {
    const key = c.parentId !== null && eco.clades.has(c.parentId) ? c.parentId : null;
    const arr = childrenMap.get(key) ?? [];
    arr.push(c);
    childrenMap.set(key, arr);
  }

  const ordered: CladeRecord[] = [];
  const walk = (parentId: number | null) => {
    const list = childrenMap.get(parentId);
    if (!list) return;
    list.sort((a, b) => a.birthTick - b.birthTick);
    for (const c of list) {
      ordered.push(c);
      walk(c.id);
    }
  };
  walk(null);

  // Limit display to the 14 most significant (active first, then highest peak) if many clades exist
  let visible = ordered;
  if (ordered.length > 14) {
    const ranked = [...ordered].sort((a, b) => {
      if (a.currentCount > 0 && b.currentCount === 0) return -1;
      if (b.currentCount > 0 && a.currentCount === 0) return 1;
      return b.peakCount - a.peakCount;
    });
    const keep = new Set(ranked.slice(0, 14).map((c) => c.id));
    visible = ordered.filter((c) => keep.has(c.id));
  }

  const padL = 10;
  const padR = 98;
  const padY = 16;
  const maxTick = Math.max(120, eco.tick);
  const usableW = Math.max(40, width - padL - padR);
  const usableH = Math.max(40, height - padY * 2);

  const yMap = new Map<number, number>();
  for (let i = 0; i < visible.length; i++) {
    const y =
      visible.length === 1 ? height * 0.5 : padY + (i / (visible.length - 1)) * usableH;
    yMap.set(visible[i]!.id, y);
  }

  const xOfTick = (t: number) => padL + clamp(t / maxTick, 0, 1) * usableW;

  // Faint timeline grid ticks
  ctx.strokeStyle = 'rgba(170, 218, 236, 0.08)';
  ctx.lineWidth = 1;
  for (let g = 1; g <= 3; g++) {
    const gx = padL + (usableW * g) / 4;
    ctx.beginPath();
    ctx.moveTo(gx, 8);
    ctx.lineTo(gx, height - 8);
    ctx.stroke();
  }

  // Draw parent-to-child cladogram connectors
  for (const c of visible) {
    const xStart = xOfTick(c.birthTick);
    const xEnd = xOfTick(c.extinctTick ?? eco.tick);
    const y = yMap.get(c.id)!;
    const active = c.currentCount > 0;

    if (c.parentId !== null && yMap.has(c.parentId)) {
      const py = yMap.get(c.parentId)!;
      ctx.strokeStyle = hslCss(c.hue, 0.72, 0.62, active ? 0.5 : 0.2);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(xStart, py);
      ctx.bezierCurveTo(xStart, (py + y) * 0.5, xStart, y, xStart + 6, y);
      ctx.stroke();
    }

    // Horizontal lineage branch
    ctx.strokeStyle = hslCss(c.hue, 0.85, 0.64, active ? 0.88 : 0.25);
    ctx.lineWidth = active ? clamp(1.3 + Math.sqrt(c.currentCount) * 0.28, 1.4, 3.6) : 1.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(xStart, y);
    ctx.lineTo(Math.max(xStart + 3, xEnd), y);
    ctx.stroke();

    // Terminal node
    const tipX = Math.max(xStart + 3, xEnd);
    if (active) {
      ctx.fillStyle = hslCss(c.hue, 0.95, 0.75, 0.95);
      ctx.beginPath();
      ctx.arc(tipX, y, clamp(2.4 + Math.sqrt(c.currentCount) * 0.22, 2.5, 5.0), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(170, 195, 210, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tipX - 2.5, y - 2.5);
      ctx.lineTo(tipX + 2.5, y + 2.5);
      ctx.moveTo(tipX + 2.5, y - 2.5);
      ctx.lineTo(tipX - 2.5, y + 2.5);
      ctx.stroke();
    }

    // Species name & live count on right margin
    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = active ? 'rgba(218, 242, 250, 0.88)' : 'rgba(142, 170, 184, 0.42)';
    const label = active ? `${c.name} (${c.currentCount})` : c.name;
    ctx.fillText(label, padL + usableW + 6, y);
  }

  ctx.restore();
}

/**
 * Renders live stacked population telemetry (Grazers / Omnivores / Predators + Nutrient trace).
 */
export function drawPopulationChart(canvas: HTMLCanvasElement, eco: Ecosystem): void {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(220, rect.width || 276);
  const height = Math.max(94, rect.height || 104);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const hist = eco.history;
  if (hist.length < 2) {
    ctx.restore();
    return;
  }

  const padX = 4;
  const padT = 10;
  const padB = 16;
  const plotW = width - padX * 2;
  const plotH = height - padT - padB;

  let maxPop = 80;
  for (let i = 0; i < hist.length; i++) {
    if (hist[i]!.total > maxPop) maxPop = hist[i]!.total;
  }
  maxPop = Math.ceil(maxPop / 20) * 20;

  const xAt = (i: number) => padX + (i / (hist.length - 1)) * plotW;
  const yOf = (val: number) => padT + plotH - clamp(val / maxPop, 0, 1) * plotH;

  // Helper to draw stacked band
  const drawBand = (
    topFn: (i: number) => number,
    botFn: (i: number) => number,
    fill: string,
    stroke: string
  ) => {
    ctx.beginPath();
    for (let i = 0; i < hist.length; i++) {
      const x = xAt(i);
      const y = yOf(topFn(i));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = hist.length - 1; i >= 0; i--) {
      ctx.lineTo(xAt(i), yOf(botFn(i)));
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < hist.length; i++) {
      const x = xAt(i);
      const y = yOf(topFn(i));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  };

  // Stacked: Grazers (bottom), Omnivores (mid), Predators (top)
  drawBand(
    (i) => hist[i]!.grazers,
    () => 0,
    'rgba(78, 214, 224, 0.24)',
    'rgba(92, 225, 230, 0.85)'
  );
  drawBand(
    (i) => hist[i]!.grazers + hist[i]!.omnivores,
    (i) => hist[i]!.grazers,
    'rgba(88, 214, 168, 0.22)',
    'rgba(104, 228, 178, 0.82)'
  );
  drawBand(
    (i) => hist[i]!.total,
    (i) => hist[i]!.grazers + hist[i]!.omnivores,
    'rgba(242, 168, 86, 0.26)',
    'rgba(248, 182, 102, 0.9)'
  );

  // Dashed nutrient equilibrium overlay
  ctx.strokeStyle = 'rgba(182, 240, 212, 0.55)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  for (let i = 0; i < hist.length; i++) {
    const x = xAt(i);
    const y = padT + plotH - clamp(hist[i]!.avgNutrient, 0, 1.2) * plotH * 0.82;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Minimal legend along bottom
  ctx.font = '500 8.5px "JetBrains Mono", monospace';
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(92, 225, 230, 0.85)';
  ctx.fillText('GRAZER', padX, height - 1);
  ctx.fillStyle = 'rgba(104, 228, 178, 0.85)';
  ctx.fillText('OMNI', padX + 52, height - 1);
  ctx.fillStyle = 'rgba(248, 182, 102, 0.9)';
  ctx.fillText('PRED', padX + 92, height - 1);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(165, 204, 218, 0.65)';
  ctx.fillText(`PEAK ${maxPop}`, width - padX, height - 1);

  ctx.restore();
}

/**
 * Renders live evolutionary drift sparklines:
 * Avg Body Size (cyan), Avg Predation Diet (amber), and Kuramoto Choir Synchrony (seafoam).
 */
export function drawTraitDriftChart(canvas: HTMLCanvasElement, eco: Ecosystem): void {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(220, rect.width || 276);
  const height = Math.max(76, rect.height || 82);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const hist = eco.history;
  if (hist.length < 2) {
    ctx.restore();
    return;
  }

  const padX = 4;
  const padT = 8;
  const padB = 16;
  const plotW = width - padX * 2;
  const plotH = height - padT - padB;
  const xAt = (i: number) => padX + (i / (hist.length - 1)) * plotW;

  const drawCurve = (valFn: (i: number) => number, color: string) => {
    ctx.beginPath();
    for (let i = 0; i < hist.length; i++) {
      const x = xAt(i);
      const y = padT + plotH - clamp(valFn(i), 0, 1) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  };

  drawCurve((i) => (hist[i]!.avgBodySize - 0.65) / 1.4, 'rgba(92, 225, 230, 0.9)');
  drawCurve((i) => hist[i]!.avgDiet, 'rgba(244, 178, 96, 0.9)');
  drawCurve((i) => hist[i]!.choirSync, 'rgba(104, 232, 182, 0.92)');

  ctx.font = '500 8.5px "JetBrains Mono", monospace';
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(92, 225, 230, 0.88)';
  ctx.fillText('SIZE', padX, height - 1);
  ctx.fillStyle = 'rgba(244, 178, 96, 0.9)';
  ctx.fillText('DIET', padX + 38, height - 1);
  ctx.fillStyle = 'rgba(104, 232, 182, 0.92)';
  ctx.fillText('SYNC', padX + 76, height - 1);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(165, 204, 218, 0.72)';
  ctx.fillText(`${Math.round(eco.choirSynchrony * 100)}% CHOIR`, width - padX, height - 1);

  ctx.restore();
}
